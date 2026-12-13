import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { buildAgentSkill } from '@10db/agent-skill';
import { LIST_SETTLED_WINDOW, ProjectDto, TaskDto, TaskStatus, type TaskId } from '@10db/contracts';
import { latestEventSeq, listEventsAfter, setTaskStatus } from '@10db/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { startDaemonWithProfiles } from './daemon-with-profiles';
import { createTempRepo, tempDir, type TempDir } from './fixtures';

// The 10db-task skill's `tasks --title`: the bundled CLI, in a process of its own under a temp HOME, finds
// tasks by title in a real daemon's task list with the skill's own token.

/** Planted in the text a match never prints. */
const PRIVATE = 'PRIVATE-xyz';

let home: TempDir;
let shipped: TempDir;
let repos: TempDir[];
let daemon: RunningDaemon;
let api: ReturnType<typeof apiClient>;

beforeAll(async () => {
  home = tempDir('tasks home');
  shipped = tempDir('tasks skill');
  repos = [];
  await buildAgentSkill(shipped.path);
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    // Where the CLI looks for daemon.json and its token under that HOME.
    dataDir: join(home.path, 'Library', 'Application Support', '10db'),
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'warn',
    caffeinate: () => null,
    watch: false,
    builderHome: home.path,
    agentSkill: { kind: 'not_installable', reason: 'other_data_dir', shippedDir: shipped.path },
  });
  api = apiClient(daemon.url, daemon.token);
});
afterAll(async () => {
  await daemon.stop();
  for (const dir of [home, shipped, ...repos]) dir.cleanup();
});

/** The bundled CLI; never synchronous, which would stop the daemon in this process from answering. */
async function cli(...args: string[]) {
  try {
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      [join(shipped.path, 'tendb.mjs'), ...args],
      { cwd: home.path, env: { HOME: home.path, PATH: process.env['PATH'] } },
    );
    return { code: 0, stdout, stderr };
  } catch (e) {
    return z.object({ code: z.number(), stdout: z.string(), stderr: z.string() }).parse(e);
  }
}

async function found(...args: string[]): Promise<unknown> {
  const ran = await cli('tasks', ...args);
  expect(ran).toMatchObject({ code: 0, stderr: '' });
  expect(ran.stdout).not.toContain(PRIVATE);
  return JSON.parse(ran.stdout);
}

async function createProject(name: string): Promise<ProjectDto> {
  const repo = createTempRepo();
  repos.push(repo);
  return api.post('/projects', ProjectDto, {
    name,
    repoPath: realpathSync(repo.path),
    gateCommand: 'make gate',
    workspaceMode: 'shared',
    areas: [{ name: 'src', globs: ['src/**'] }],
  });
}

function createTask(project: ProjectDto, title: string): Promise<TaskDto> {
  return api.post(`/projects/${project.id}/tasks`, TaskDto, {
    title,
    why: PRIVATE,
    description: `${PRIVATE} importer`,
    acceptanceCriteria: [PRIVATE],
    areas: ['src'],
  });
}

const setStatus = (taskId: TaskId, status: TaskStatus) => {
  daemon.state.write((ctx) => {
    setTaskStatus(ctx, taskId, status);
  });
};

describe('10db-task tasks, bundled, against the real daemon', () => {
  // Value: protects=an agent finds tasks by title through the skill's own token, open ones or all of history,
  // without the project's text and without changing anything; fails_when=the token is refused the list, the
  // daemon's rows don't parse, --all stops at the recent window, a removed or another project's task shows, or
  // a read writes; why_new=permissions (agent-skill access) and the wiring of a new command to the real list;
  // no_claim=the number of requests, which tasks-command.test.ts counts.
  it('finds open tasks, or with --all the whole history, in the named project alone', async () => {
    const alpha = await createProject('alpha');
    const beta = await createProject('beta');

    const old = await createTask(alpha, 'Importer finished long ago');
    setStatus(old.id, TaskStatus.Done);
    // Enough newer finished tasks to push that one out of the list's recent history.
    for (let i = 0; i < LIST_SETTLED_WINDOW; i += 1)
      setStatus((await createTask(alpha, `Later ${String(i)}`)).id, TaskStatus.Done);
    const open = await createTask(alpha, 'Fix the IMPORTER');
    const twin = await createTask(alpha, 'Fix the IMPORTER');
    const removed = await createTask(alpha, 'Importer removed');
    await api.post(`/tasks/${removed.id}/remove`, z.unknown());
    await createTask(beta, 'Importer elsewhere');
    const history = `/projects/${alpha.id}/tasks?history=all`;
    const before = await api.get(history, z.unknown());
    const seq = latestEventSeq(daemon.state.db);

    const project = { id: alpha.id, name: 'alpha' };
    const match = (task: TaskDto) => ({
      id: task.id,
      title: task.title,
      status: 'open',
      boardStatus: task.boardStatus,
      workstreamId: null,
    });
    const twins = [open, twin].sort((a, b) => a.id.localeCompare(b.id)).map(match);
    expect(await found('alpha', '--title', 'importer')).toEqual({
      format: 1,
      project,
      scope: 'open',
      total: 2,
      truncated: false,
      matches: twins,
    });
    expect(await found(alpha.id, '--title', 'importer', '--all')).toMatchObject({
      scope: 'all',
      total: 3,
      truncated: false,
      matches: [{ id: old.id, status: 'done', boardStatus: 'done', workstreamId: null }, ...twins],
    });
    expect(await found('alpha', '--title', 'later', '--all')).toMatchObject({
      total: LIST_SETTLED_WINDOW,
      truncated: true,
    });
    expect(await found('alpha', '--title', 'no such title', '--all')).toMatchObject({
      total: 0,
      matches: [],
    });

    expect(await cli('tasks', 'gamma', '--title', PRIVATE)).toEqual({
      code: 1,
      stdout: '',
      stderr: 'No project has that ID or name. Run context to list them.\n',
    });
    expect((await cli('help', 'tasks')).stdout).toContain(
      'usage: node tendb.mjs tasks <projectId|name> --title <literal> [--all]\neffect: read\n',
    );

    // Reading changed nothing. A project's onboarding runs on its own after it is made, so only events about
    // the projects' tasks count against the reads.
    expect(await api.get(history, z.unknown())).toEqual(before);
    const ids = new Set<string>([old.id, open.id, twin.id, removed.id]);
    expect(listEventsAfter(daemon.state.db, seq, 1000).filter((e) => ids.has(e.entityId))).toEqual(
      [],
    );
  });
});
