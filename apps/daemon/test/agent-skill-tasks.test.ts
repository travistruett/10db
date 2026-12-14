import { execFile } from 'node:child_process';
import { realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { buildAgentSkill } from '@10db/agent-skill';
import {
  GoalDto,
  LIST_SETTLED_WINDOW,
  ProjectDto,
  TaskDto,
  TaskStatus,
  type TaskId,
} from '@10db/contracts';
import {
  latestEventSeq,
  listEventsAfter,
  setAppSetting,
  setTaskExternal,
  setTaskStatus,
} from '@10db/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { startDaemonWithProfiles } from './daemon-with-profiles';
import { createTempRepo, tempDir, type TempDir } from './fixtures';

// The 10db-task skill's `tasks --title` and `task --board`: the bundled CLI, in a process of its own under a
// temp HOME, reads a real daemon's task list with the skill's own token.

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

function createTask(
  project: ProjectDto,
  title: string,
  dependsOn: readonly TaskId[] = [],
): Promise<TaskDto> {
  return api.post(`/projects/${project.id}/tasks`, TaskDto, {
    title,
    why: PRIVATE,
    description: `${PRIVATE} importer`,
    acceptanceCriteria: [PRIVATE],
    areas: ['src'],
    dependsOn,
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
      parked: false,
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

  // Value: protects=an agent reads one task's attachment count and recorded Linear hold through the skill's own
  // token, a task past the recent history included; fails_when=the daemon's row doesn't parse, the reach misses
  // the old task, a settled count reads as zero, a prerequisite reads as a Linear hold, or a file name, link path
  // or other text is printed; why_new=permissions (agent-skill access) and the wiring to the real list;
  // no_claim=blocked text and redaction, which task-board.test.ts covers.
  it('task --board says what one task carries and holds, an old settled one included', async () => {
    const gamma = await createProject('gamma');
    // In the builder's home, which a linked file must be.
    const file = join(home.path, `${PRIVATE}.md`);
    writeFileSync(file, `# ${PRIVATE}\n`);
    const attach = async (task: TaskDto) => {
      expect(await cli('edit', task.id, '--attach', file)).toMatchObject({ code: 0 });
    };

    const old = await createTask(gamma, 'Old');
    await attach(old);
    setStatus(old.id, TaskStatus.Done);
    for (let i = 0; i < LIST_SETTLED_WINDOW; i += 1)
      setStatus((await createTask(gamma, `Newer ${String(i)}`)).id, TaskStatus.Done);
    const carried = await createTask(gamma, 'Carries a file and a link');
    await attach(carried);
    await api.post(`/tasks/${carried.id}/links`, z.unknown(), { path: file });
    const waiting = await createTask(gamma, 'Waits on a task', [carried.id]);
    const held = await createTask(gamma, 'Held by Linear');
    daemon.state.write((ctx) => {
      setTaskExternal(ctx, held.id, {
        kind: 'linear',
        id: 'AMP-7',
        issueId: 'issue-7',
        url: `https://linear.app/x/issue/AMP-7/${PRIVATE}`,
      });
      setAppSetting(ctx, `linear-start.${held.id}`, {
        checkedAt: new Date().toISOString(),
        issue: 'AMP-7',
        hold: { planFirst: true, blockedBy: ['AMP-3'] },
      });
    });
    const parked = await createTask(gamma, 'Parked, yet ready');
    expect(await cli('move', parked.id, 'Icebox')).toMatchObject({ code: 0 });

    const recent = await api.get(
      `/projects/${gamma.id}/tasks`,
      z.array(z.object({ id: z.string() })),
    );
    expect(recent.map((row) => row.id)).not.toContain(old.id);
    const history = `/projects/${gamma.id}/tasks?history=all`;
    const before = await api.get(history, z.unknown());
    const seq = latestEventSeq(daemon.state.db);

    const board = async (task: TaskDto): Promise<unknown> => {
      const ran = await cli('task', task.id, '--board');
      expect(ran).toMatchObject({ code: 0, stderr: '' });
      expect(ran.stdout).not.toContain(PRIVATE);
      return JSON.parse(ran.stdout);
    };
    const open = (task: TaskDto) => ({
      format: 1,
      taskId: task.id,
      projectId: gamma.id,
      status: 'open',
      boardStatus: task.boardStatus,
      settled: false,
      parked: false,
      attachmentCount: 0,
      prerequisiteDepth: null,
      // One linked task makes the project one that works from Linear, so the daemon marks the others.
      linearUnlinked: true,
      lastRecordedLinearHold: null,
      blocked: null,
    });
    expect(await board(carried)).toEqual({ ...open(carried), attachmentCount: 2 });
    expect(await board(waiting)).toEqual(open(waiting));
    expect(await board(parked)).toEqual({ ...open(parked), parked: true });
    expect(await board(held)).toEqual({
      ...open(held),
      linearUnlinked: false,
      lastRecordedLinearHold: { planFirst: true, blockedBy: ['AMP-3'] },
    });
    expect(await board(old)).toEqual({
      ...open(old),
      status: 'done',
      boardStatus: 'done',
      settled: true,
      parked: null,
      attachmentCount: null,
      linearUnlinked: null,
    });
    expect((await cli('help', 'task')).stdout).toContain(
      'usage: node tendb.mjs task <taskId> [--progress | --board]\neffect: read\n',
    );

    expect(await api.get(history, z.unknown())).toEqual(before);
    const ids = new Set<string>([old.id, carried.id, waiting.id, held.id, parked.id]);
    expect(listEventsAfter(daemon.state.db, seq, 1000).filter((e) => ids.has(e.entityId))).toEqual(
      [],
    );
  });

  // Value: protects=an agent sees in every read that shows readiness that a column of the builder's own holds a
  // ready task, so it doesn't try to start it; fails_when=a read says false or nothing for a parked card, goes by
  // the column's label, keeps true after the card returns, or invents a value for a finished or cancelled task;
  // why_new=escaped bug: task, --progress and tasks showed a parked task as ready and only start refused it;
  // no_claim=what is printed when an answer names no column.
  it('says a ready task in a column of any name is parked, in every read, until it returns', async () => {
    const delta = await createProject('delta');
    const column = await api.post(
      `/projects/${delta.id}/board-columns`,
      z.object({ id: z.string() }),
      // A name that sounds like a state: the column holds the card whatever it is called.
      { name: 'Ready soon' },
    );
    const task = await createTask(delta, 'Waits in its own column');
    const done = await createTask(delta, 'Finished');
    setStatus(done.id, TaskStatus.Done);
    const dropped = await createTask(delta, 'Dropped');
    await api.post(`/tasks/${dropped.id}/remove`, z.unknown());
    expect(await cli('move', task.id, 'Ready soon')).toMatchObject({ code: 0 });

    const read = async (...args: string[]): Promise<unknown> => {
      const ran = await cli(...args);
      expect(ran).toMatchObject({ code: 0, stderr: '' });
      expect(ran.stdout).not.toContain(column.id);
      return JSON.parse(ran.stdout);
    };
    const reads = async () => ({
      task: await read('task', task.id),
      progress: await read('task', task.id, '--progress'),
      board: await read('task', task.id, '--board'),
      tasks: await read('tasks', delta.id, '--title', 'own column'),
      context: await read('context'),
    });
    const saying = (parked: boolean) => {
      const card = { id: task.id, boardStatus: 'ready', parked };
      return {
        task: { status: 'open', boardStatus: 'ready', parked },
        progress: { status: 'open', boardStatus: 'ready', parked },
        board: { status: 'open', boardStatus: 'ready', parked },
        tasks: { matches: [card] },
        // The temp HOME is no project's folder, so context lists every project.
        context: {
          projects: expect.arrayContaining([
            expect.objectContaining({
              id: delta.id,
              openTasks: [expect.objectContaining(card)],
            }),
          ]) as unknown,
        },
      };
    };

    const seq = latestEventSeq(daemon.state.db);
    expect(await reads()).toMatchObject(saying(true));
    expect(
      listEventsAfter(daemon.state.db, seq, 1000).filter((e) => e.entityId === task.id),
    ).toEqual([]);
    expect(await cli('start', task.id)).toMatchObject({
      code: 1,
      stderr: expect.stringContaining('is parked in Ready soon') as unknown,
    });

    expect(await cli('move', task.id, 'state')).toMatchObject({ code: 0 });
    expect(await reads()).toMatchObject(saying(false));

    for (const settled of [done, dropped]) {
      expect(await read('task', settled.id)).toMatchObject({ parked: null });
      expect(await read('task', settled.id, '--progress')).toMatchObject({ parked: null });
    }
    expect(await read('tasks', delta.id, '--title', 'finished', '--all')).toMatchObject({
      matches: [{ id: done.id, parked: null }],
    });

    // Goal detail is text: a parked card's line gains a last field, and no other line changes.
    const goal = await api.post(`/projects/${delta.id}/goals/adopt`, GoalDto, {
      text: [
        '---',
        'title: Parked in a goal',
        'objective: See what is parked.',
        'criteria:',
        '  - text: It shows',
        '    check: accept',
        'tasks:',
        '  - { key: held, title: Held, areas: [src], criteria: [It holds] }',
        '  - { key: free, title: Free, areas: [src], criteria: [It holds] }',
        '  - { key: past, title: Past, areas: [src], criteria: [It holds] }',
        '---',
      ].join('\n'),
    });
    const [held, free, past] = goal.taskIds;
    if (!held || !free || !past) throw new Error('no goal tasks');
    for (const id of [held, past])
      expect(await cli('move', id, 'Ready soon')).toMatchObject({ code: 0 });
    // Finished while still carrying its column: history, which says nothing of being parked.
    setStatus(past, TaskStatus.Done);
    const detail = await cli('goals', delta.id, goal.id);
    expect(detail).toMatchObject({ code: 0, stderr: '' });
    expect(detail.stdout).not.toContain(column.id);
    expect(detail.stdout.trimEnd().split('Tasks:\n')[1]?.split('\n')).toEqual([
      `  ${held}\tready\tHeld\tparked`,
      `  ${free}\tready\tFree`,
      expect.not.stringContaining('parked'),
    ]);
  });
});
