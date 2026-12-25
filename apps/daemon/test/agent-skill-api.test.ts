import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import {
  connectionFrom,
  httpApi,
  httpExchange,
  jsonApi,
  runCommand,
  type CommandDeps,
} from '@10db/agent-skill';
import {
  ActivityPageDto,
  Answerer,
  AppliesDto,
  KnowledgeListDto,
  mintId,
  ProjectDto,
  skillMailboxSigningText,
  TaskAttachmentDto,
} from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { openSkillMailbox } from '../src/agent-skill';
import type { RunningDaemon } from '../src/daemon';
import { silentLogger } from '../src/log';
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
let closedPort: number;

/** A loopback port that refuses a connect: one the system just gave out and got back. */
async function portNothingListensOn(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  if (address === null || typeof address === 'string') throw new Error('no port');
  return address.port;
}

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
  closedPort = await portNothingListensOn();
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
  return portBlocked ? { ...conn, base: `http://127.0.0.1:${String(closedPort)}` } : conn;
}

/** The skill's commands over the daemon's real HTTP, with the repo as the working directory. */
function skill(version: string = VERSION, opts: { portBlocked?: boolean } = {}) {
  const lines: string[] = [];
  const exchange = httpExchange(connection(opts.portBlocked ?? false), version);
  const deps: CommandDeps = {
    exchange,
    api: jsonApi(exchange),
    readInput: () => '',
    writeNew: (path, bytes) => {
      writeFileSync(path, bytes, { flag: 'wx' });
    },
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

  it("a decision and a principle it records are an agent's, found by search and in a task's briefing", async () => {
    const { first } = await createTwoTasks();
    await skill().run(
      'decision',
      project.id,
      file('decision.json', {
        question: 'Which queue does the first task use?',
        choice: 'The durable one',
        rationale: 'It survives a restart.',
      }),
    );
    await skill().run(
      'principle',
      project.id,
      file('principle.json', { statement: 'Queues are durable.', kind: 'policy' }),
    );

    const { items } = await api.get(
      `/projects/${project.id}/knowledge?q=durable`,
      KnowledgeListDto,
    );
    expect(items).toHaveLength(2);
    expect(items).toContainEqual(
      expect.objectContaining({ kind: 'decision', decidedBy: Answerer.Agent }),
    );
    expect(items).toContainEqual(
      expect.objectContaining({
        kind: 'principle',
        speaker: Answerer.Agent,
        confirmedBy: Answerer.Agent,
      }),
    );
    // What applies to a task at a step is the read its lane's briefing is made of.
    const applies = await api.get(
      `/projects/${project.id}/applies?task=${first.id}&stage=building`,
      AppliesDto,
    );
    const briefed = [...applies.applies, ...applies.might].map((r) => r.id).sort();
    expect(briefed).toEqual(items.map((i) => i.id).sort());
  });

  it("finds an action, reads what it takes, and sets a record's places with it once tried", async () => {
    await skill().run(
      'principle',
      project.id,
      file('principle.json', { statement: 'Queues are durable.', kind: 'policy' }),
    );
    const records = async () =>
      (await api.get(`/projects/${project.id}/knowledge?q=durable`, KnowledgeListDto)).items;
    const [record] = await records();
    if (!record) throw new Error('no record');

    const found = skill();
    await found.run('actions', 'places', 'tags');
    expect(found.lines.join('\n')).toMatch(/^knowledge\.set-places /m);
    const read = skill();
    await read.run('action', 'knowledge.set-places');
    expect(read.lines.join('\n')).toContain('Ids: projectId\nFields:\n  records ');

    const places = file('places.json', {
      projectId: project.id,
      records: [{ kind: record.kind, id: record.id, tags: { parts: ['src'] } }],
    });
    const tried = skill();
    await tried.run('do', 'knowledge.set-places', places, '--dry-run');
    expect(JSON.parse(tried.lines.join('\n'))).toEqual({ dryRun: true, wouldTag: 1 });
    expect(await records()).toMatchObject([{ tags: { parts: [] } }]);
    await skill().run('do', 'knowledge.set-places', places);
    expect(await records()).toMatchObject([{ tags: { parts: ['src'] } }]);
  });

  it('leaves the old and new value of a setting in Activity, and Undo keeps what the builder set since', async () => {
    const hazard = (name: string) => ({ name, globs: [`${name}/**`], commands: [] });
    const hazards = [...project.hazards, hazard('schema')];
    const change = file('settings.json', { projectId: project.id, hazards });
    await skill().run('do', 'projects.change-settings', change);
    const page = await api.get(`/activity/page?project=${project.id}&agents=true`, ActivityPageDto);
    expect(page.rows).toMatchObject([
      { line: 'An agent changed Hazards: added schema (schema/**)', undone: false },
    ]);

    await api.patch(`/projects/${project.id}`, ProjectDto, { hazards: [hazard('builder')] });
    await expect(
      api.post(`/activity/${String(page.rows[0]?.seq)}/undo`, z.unknown()),
    ).rejects.toThrow(
      '409: {"error":"conflict","message":"Nothing was put back. Changed since: Hazards"}',
    );
    const [now] = await api.get('/projects', z.array(ProjectDto));
    expect(now?.hazards).toEqual([hazard('builder')]);
  });

  it("tells a change in Activity whose body says dryRun, which its route drops and doesn't obey", async () => {
    const { first } = await createTwoTasks();
    const hazards = [...project.hazards, { name: 'schema', globs: ['schema/**'], commands: [] }];
    const settings = file('settings.json', { projectId: project.id, hazards, dryRun: true });
    await skill().run('do', 'projects.change-settings', settings);
    const edit = file('edit.json', { taskId: first.id, title: 'Renamed', dryRun: true });
    await skill().run('do', 'tasks.edit', edit);

    const page = await api.get(`/activity/page?project=${project.id}&agents=true`, ActivityPageDto);
    expect(page.rows).toMatchObject([
      { line: 'An agent changed a task', body: `${first.title} → Renamed` },
      { line: 'An agent changed Hazards: added schema (schema/**)' },
      { line: 'An agent created a task', body: `Second\n${first.title}`, count: 2 },
    ]);
  });
});

// Codex's workspace-write sandbox blocks every connect, loopback included, but lets the session write its temp
// dir: the skill falls back to the daemon's file mailbox, which runs the same API, guards and token.
describe('the 10db-task skill through the mailbox when the port is blocked', () => {
  it('context, an attaching edit, and an action that sends and answers a picture reach the daemon', async () => {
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

    const icon = join(scratch.path, 'icon.png');
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    writeFileSync(icon, png);
    const id = `projectId=${project.id}`;
    const act = (...args: string[]) => skill(VERSION, { portBlocked: true }).run('do', ...args);
    await act('projects.set-icon', '--id', id, '--file', icon);
    const saved = join(scratch.path, 'saved.png');
    await act('projects.get-icon', '--id', id, '--out', saved);
    expect(readFileSync(saved).equals(png)).toBe(true);
  });

  it('refuses a request without the skill token, as the port does', async () => {
    const conn = { ...connection(true), token: 'not-the-token' };
    await expect(httpApi(conn, VERSION)('GET', '/projects')).rejects.toMatchObject({
      status: 401,
    });
  });

  /** Puts a request in the mailbox as the skill does, by rename, and returns the status the daemon answers. */
  async function send(id: string, request: Record<string, unknown>): Promise<number> {
    const dir = mailboxDir();
    const answer = join(dir, `${id}.res.json`);
    rmSync(answer, { force: true });
    writeFileSync(join(dir, `${id}.staged`), JSON.stringify(request));
    renameSync(join(dir, `${id}.staged`), join(dir, `${id}.req.json`));
    await waitFor(() => existsSync(answer));
    return z.object({ status: z.number() }).parse(JSON.parse(readFileSync(answer, 'utf8'))).status;
  }

  // The folder is readable by this user's other processes, so what lies in it must not be a way in: a request
  // read there and written again is refused, and so is one that carries the token itself.
  it('takes a signature once, and never a token written into the request', async () => {
    const { token } = connection(false);
    const id = 'signedrequest0001';
    const sentAt = Date.now();
    const call = { method: 'GET', path: '/projects', headers: {} };
    const signed = {
      ...call,
      hasBody: false,
      sentAt,
      signature: createHmac('sha256', token)
        .update(skillMailboxSigningText({ id, sentAt, ...call, bodySha256: '' }))
        .digest('hex'),
    };
    expect(await send(id, signed)).toBe(200);
    expect(await send(id, signed)).toBe(401);
    expect(
      await send('tokenrequest00001', {
        ...signed,
        headers: { authorization: `Bearer ${token}` },
        signature: '0'.repeat(64),
      }),
    ).toBe(401);
  });

  it('never follows a link or reads a folder at a request name, and goes away with the daemon', async () => {
    const dir = mailboxDir();
    const target = join(scratch.path, 'elsewhere.json');
    const request = JSON.stringify({
      method: 'GET',
      path: '/projects',
      headers: {},
      hasBody: false,
      sentAt: Date.now(),
      signature: '0'.repeat(64),
    });
    mkdirSync(scratch.path, { recursive: true });
    writeFileSync(target, request);
    const linked = 'linkedrequest0001';
    const folder = 'folderrequest0001';
    symlinkSync(target, join(dir, `${linked}.req.json`));
    mkdirSync(join(dir, `${folder}.req.json`));
    // A request sent after them is answered only once the daemon has looked at both.
    await skill(VERSION, { portBlocked: true }).run('context');
    // The folder is removed off the main thread.
    await waitFor(() => !existsSync(join(dir, `${folder}.req.json`)));
    for (const id of [linked, folder]) {
      expect(existsSync(join(dir, `${id}.req.json`))).toBe(false);
      expect(existsSync(join(dir, `${id}.res.json`))).toBe(false);
    }
    expect(readFileSync(target, 'utf8')).toBe(request);

    await daemon.stop();
    expect(existsSync(dir)).toBe(false);
  });

  it('never writes an answer through a link planted beside it', async () => {
    const dir = mailboxDir();
    mkdirSync(scratch.path, { recursive: true });
    const target = join(scratch.path, 'mine.txt');
    writeFileSync(target, 'the builder wrote this');
    const id = 'plantedlink000001';
    symlinkSync(target, join(dir, `${id}.res.json.tmp`));
    symlinkSync(target, join(dir, `${id}.res.json`));
    writeFileSync(join(dir, `${id}.req.json`), 'not a request');
    await waitFor(() => lstatSync(join(dir, `${id}.res.json`)).isFile());
    expect(readFileSync(target, 'utf8')).toBe('the builder wrote this');
    expect(JSON.parse(readFileSync(join(dir, `${id}.res.json`), 'utf8'))).toMatchObject({
      status: 400,
    });
  });

  // The sweep runs in the watcher's callback, where a throw would end the daemon.
  it('sweeps a stale folder an agent left there, and keeps answering', async () => {
    let time = Date.now();
    mkdirSync(scratch.path, { recursive: true });
    const box = openSkillMailbox({
      tmpRoot: scratch.path,
      token: 'tok',
      handle: () => Promise.resolve(new Response('{}')),
      logger: silentLogger,
      now: () => time,
    });
    try {
      mkdirSync(join(box.dir, 'stray'));
      writeFileSync(join(box.dir, 'stray', 'file'), 'x');
      time += 6 * 60_000;
      writeFileSync(join(box.dir, 'nudge'), '');
      await waitFor(() => !existsSync(join(box.dir, 'stray')));
    } finally {
      await box.close();
    }
  });
});
