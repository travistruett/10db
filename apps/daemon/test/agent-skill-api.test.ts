import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { connectionFrom, runCommand, httpApi, type CommandDeps } from '@10db/agent-skill';
import { mintId, ProjectDto, TaskAttachmentDto } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { taskListOf } from './task-list';
import { createTempRepo, isolatedGitEnv, tempDir, waitFor, type TempDir } from './fixtures';
import { startDaemonWithProfiles } from './daemon-with-profiles';

const VERSION = '0123456789ab';

let data: TempDir;
let home: TempDir;
let shipped: TempDir;
let repo: TempDir;
let scratch: TempDir;
let daemon: RunningDaemon;
let api: ReturnType<typeof apiClient>;
let project: ProjectDto;

// A temp builderHome and a placement that installs nothing keep the daemon off the real home, while the
// shipped version still turns the skill's version check on.
beforeEach(async () => {
  data = tempDir('skill api data');
  home = tempDir('skill api home');
  shipped = tempDir('skill api shipped');
  repo = createTempRepo();
  scratch = tempDir('skill api files');
  writeFileSync(join(shipped.path, 'VERSION'), `${VERSION}\n`);
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    dataDir: data.path,
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'warn',
    caffeinate: () => null,
    watch: false,
    builderHome: home.path,
    agentSkill: { kind: 'not_installable', reason: 'other_data_dir', shippedDir: shipped.path },
  });
  api = apiClient(daemon.url, daemon.token);
  project = await api.post('/projects', ProjectDto, {
    name: 'demo',
    repoPath: realpathSync(repo.path),
    gateCommand: 'make gate',
    workspaceMode: 'shared',
    areas: [{ name: 'src', globs: ['src/**'] }],
  });
});
afterEach(async () => {
  await daemon.stop();
  for (const dir of [data, home, shipped, repo, scratch]) dir.cleanup();
});

/** The mailbox the daemon names in its daemon.json. */
function mailboxDir(): string {
  const named = z
    .object({ mailbox: z.string() })
    .parse(JSON.parse(readFileSync(join(data.path, 'daemon.json'), 'utf8')));
  return named.mailbox;
}

/**
 * The connection the CLI reads: the daemon's own daemon.json and agent-skill-token, never the window's token.
 * `portBlocked` points it at a port nothing answers, as a sandbox that blocks loopback leaves the skill.
 */
function connection(portBlocked: boolean) {
  const conn = connectionFrom(data.path, (path) => readFileSync(path, 'utf8'));
  return portBlocked ? { ...conn, base: 'http://127.0.0.1:1' } : conn;
}

/** The skill's commands over the daemon's real HTTP, with the repo as the working directory. */
function skill(version: string = VERSION, opts: { portBlocked?: boolean } = {}) {
  const lines: string[] = [];
  const deps: CommandDeps = {
    api: httpApi(connection(opts.portBlocked ?? false), version),
    out: (line) => lines.push(line),
    cwd: repo.path,
    git: (args, cwd) => {
      try {
        return execFileSync('git', [...args], {
          cwd,
          encoding: 'utf8',
          env: isolatedGitEnv(),
          stdio: ['ignore', 'pipe', 'ignore'],
        });
      } catch {
        return null;
      }
    },
    readFile: (path) => readFileSync(path, 'utf8'),
    realpath: (path) => realpathSync(path),
    fileSize: (path) => statSync(path).size,
  };
  return { lines, run: (...argv: string[]) => runCommand(argv, deps) };
}

function file(name: string, content: unknown): string {
  mkdirSync(scratch.path, { recursive: true });
  const path = join(scratch.path, name);
  writeFileSync(path, JSON.stringify(content));
  return path;
}

const draft = (title: string, extra: Record<string, unknown> = {}) => ({
  title,
  why: 'It matters to the builder.',
  acceptanceCriteria: ['It holds'],
  areas: ['src'],
  ...extra,
});

async function createTwoTasks() {
  const s = skill();
  await s.run('create', project.id, file('a.json', draft('First')));
  const [first] = await api.get(`/projects/${project.id}/tasks`, taskListOf(project.id));
  if (!first) throw new Error('no first task');
  await s.run('create', project.id, file('b.json', draft('Second', { dependsOn: [first.id] })));
  const tasks = await api.get(`/projects/${project.id}/tasks`, taskListOf(project.id));
  const second = tasks.find((t) => t.title === 'Second');
  if (!second) throw new Error('no second task');
  return { first, second };
}

describe('the 10db-task skill against the real daemon', () => {
  it('create posts a task the daemon lists with its dependsOn, and context shows the dependency', async () => {
    const { first, second } = await createTwoTasks();
    expect(second.dependsOn).toEqual([first.id]);

    const s = skill();
    await s.run('context');
    const out = z
      .object({
        matched: z.number(),
        skillVersion: z.string().nullable(),
        projects: z.array(
          z.object({
            openTasks: z.array(z.object({ id: z.string(), dependsOn: z.array(z.string()) })),
          }),
        ),
      })
      .parse(JSON.parse(s.lines.join('\n')));
    expect(out.matched).toBe(1);
    expect(out.skillVersion).toBe(VERSION);
    expect(out.projects[0]?.openTasks.find((t) => t.id === second.id)?.dependsOn).toEqual([
      first.id,
    ]);

    // An edit that only attaches streams the file to the daemon, which keeps and lists it.
    const spec = join(scratch.path, 'spec.md');
    writeFileSync(spec, '# Client spec\n');
    await skill().run('edit', first.id, '--attach', spec);
    expect(
      await api.get(`/tasks/${first.id}/attachments`, z.array(TaskAttachmentDto)),
    ).toMatchObject([{ name: 'spec.md', size: 14, description: 'Client spec' }]);
  });

  // A task row carries no projectId, so join must take the project from where it found the task. The
  // demo project delivers locally, so the daemon's own refusal shows the post reached the project.
  it('join posts to the project that holds the task', async () => {
    const { first } = await createTwoTasks();
    await expect(skill().run('join', first.id, mintId('Batch'))).rejects.toThrow(
      /delivers locally/,
    );
  });

  // The skill's token reaches only the routes its commands call, so each command here runs on its own
  // token against the real allowlist: one left out of it answers 403 and the command throws.
  it('project prints the gate command and base branch, and the reads and hazards reach the daemon', async () => {
    const s = skill();
    await s.run('project', 'demo');
    expect(JSON.parse(s.lines.join('\n'))).toMatchObject({
      gate: { command: 'make gate' },
      baseBranch: 'main',
    });

    await skill().run(
      'hazards',
      project.id,
      file('hazards.json', [{ name: 'seeds', globs: ['seeds/**'] }]),
    );
    const saved = (await api.get('/projects', z.array(ProjectDto))).find(
      (p) => p.id === project.id,
    );
    expect(saved?.hazards).toContainEqual(
      expect.objectContaining({ name: 'seeds', globs: ['seeds/**'] }),
    );

    await skill().run('inbox');
    await skill().run('knowledge', project.id);
    await skill().run('goals', project.id);
    await skill().run('evals', project.id);
  });
});

// Codex's workspace-write sandbox blocks every connect, loopback included, but lets the session write its temp
// dir: the skill falls back to the daemon's file mailbox, which runs the same API, guards and token.
describe('the 10db-task skill through the mailbox when the port is blocked', () => {
  it('context and an attaching edit reach the daemon', async () => {
    const { first } = await createTwoTasks();
    const s = skill(VERSION, { portBlocked: true });
    await s.run('context');
    expect(JSON.parse(s.lines.join('\n'))).toMatchObject({ matched: 1, skillVersion: VERSION });

    const spec = join(scratch.path, 'spec.md');
    writeFileSync(spec, '# Client spec\n');
    await skill(VERSION, { portBlocked: true }).run('edit', first.id, '--attach', spec);
    expect(
      await api.get(`/tasks/${first.id}/attachments`, z.array(TaskAttachmentDto)),
    ).toMatchObject([{ name: 'spec.md', size: 14, description: 'Client spec' }]);
  });

  it('refuses a request without the skill token, as the port does', async () => {
    const conn = { ...connection(true), token: 'not-the-token' };
    await expect(httpApi(conn, VERSION)('GET', '/projects')).rejects.toMatchObject({
      status: 401,
    });
  });

  it('never follows a link at a request name, and goes away with the daemon', async () => {
    const dir = mailboxDir();
    const target = join(scratch.path, 'elsewhere.json');
    const request = JSON.stringify({
      method: 'GET',
      path: '/projects',
      headers: {},
      hasBody: false,
    });
    mkdirSync(scratch.path, { recursive: true });
    writeFileSync(target, request);
    const id = 'linkedrequest0001';
    symlinkSync(target, join(dir, `${id}.req.json`));
    await waitFor(() => !existsSync(join(dir, `${id}.req.json`)));
    expect(existsSync(join(dir, `${id}.res.json`))).toBe(false);
    expect(readFileSync(target, 'utf8')).toBe(request);

    await daemon.stop();
    expect(existsSync(dir)).toBe(false);
  });
});
