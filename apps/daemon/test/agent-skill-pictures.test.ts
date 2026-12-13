import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { buildAgentSkill } from '@10db/agent-skill';
import {
  AGENT_SKILL_TOKEN_FILE,
  EventType,
  mintId,
  PageAnswer,
  PICTURE_SUMMARY_LIMITATIONS,
  ProjectDto,
  ScreenKind,
  StoryFailure,
  TaskDto,
  TaskPictureSummary,
  WorkstreamState,
  WorkstreamStep,
  type RoutePictureVerdict,
  type ScreenTheme,
  type TaskId,
  type TaskScreenId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  insertTaskPageReports,
  insertTaskScreen,
  insertWorkstream,
  latestEventSeq,
  listEventsAfter,
  listTaskScreens,
  savePictureVerdict,
  transitionWorkstream,
} from '@10db/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AGENT_SKILL_REFUSAL } from '../src/api/agent-skill-access';
import type { RunningDaemon } from '../src/daemon';
import { freePort } from '../src/preview';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { startDaemonWithProfiles } from './daemon-with-profiles';
import { FakeCamera } from './fake-camera';
import { createTempRepo, tempDir, type TempDir } from './fixtures';

// The 10db-task skill's `pictures <taskId>`: the bundled CLI, in a process of its own under a temp HOME, reads
// one task's recorded pictures, stored verdict and outlook from a real daemon with a fake browser, and so does
// the skill's token over raw HTTP. Rows are planted in the database; nothing is captured.

/** Planted in every free-text field a row can hold; it must never reach an answer. */
const PRIVATE = 'PRIVATE-xyz';
const ROUTE = `/${PRIVATE}?q=${PRIVATE}`;
const APP = `http://localhost:${String(await freePort(null))}`;
const THEME: ScreenTheme = 'default';
const VIEWPORT = { width: 1440, height: 900 };
const PAGE_TIME = '2000-01-01T00:00:00.000Z';

let home: TempDir;
let shipped: TempDir;
let repos: TempDir[];
let daemon: RunningDaemon;
let api: ReturnType<typeof apiClient>;
let cam: FakeCamera;
let skillToken: string;
let dataDir: string;

beforeAll(async () => {
  home = tempDir('pictures home');
  shipped = tempDir('pictures skill');
  repos = [];
  cam = new FakeCamera();
  await buildAgentSkill(shipped.path);
  dataDir = join(home.path, 'Library', 'Application Support', '10db');
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    dataDir,
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'warn',
    caffeinate: () => null,
    watch: false,
    builderHome: home.path,
    agentSkill: { kind: 'not_installable', reason: 'other_data_dir', shippedDir: shipped.path },
    pictures: { kind: 'given', camera: cam, prepare: () => undefined },
  });
  api = apiClient(daemon.url, daemon.token);
  skillToken = readFileSync(join(dataDir, AGENT_SKILL_TOKEN_FILE), 'utf8').trim();
});
afterAll(async () => {
  await daemon.stop();
  for (const dir of [home, shipped, ...repos]) dir.cleanup();
});

async function createProject(name: string, appUrl: string | null): Promise<ProjectDto> {
  const repo = createTempRepo();
  repos.push(repo);
  const created = await api.post('/projects', ProjectDto, {
    name,
    repoPath: realpathSync(repo.path),
    gateCommand: 'make gate',
    workspaceMode: 'shared',
    areas: [{ name: 'src', globs: ['src/**'] }],
  });
  return appUrl === null ? created : api.patch(`/projects/${created.id}`, ProjectDto, { appUrl });
}

function createTask(project: ProjectDto, title: string): Promise<TaskDto> {
  return api.post(`/projects/${project.id}/tasks`, TaskDto, {
    title: `${title} ${PRIVATE}`,
    why: 'It matters to the builder.',
    acceptanceCriteria: ['It holds'],
    areas: ['src'],
  });
}

/** A kept picture row; its file is never read by the summary, so none is written. */
function screen(taskId: TaskId, kind: ScreenKind, pageTime: string | null = PAGE_TIME) {
  const kept = daemon.state.write((ctx) =>
    insertTaskScreen(ctx, {
      taskId,
      turnId: null,
      kind,
      route: ROUTE,
      viewport: VIEWPORT,
      theme: THEME,
      sha256: randomBytes(32).toString('hex'),
      size: 1,
      width: 1440,
      height: 900,
      storedPath: join(dataDir, `${PRIVATE}.png`),
      keptSha: null,
      settled: true,
      pageTime,
      ...(kind === ScreenKind.Lane
        ? {
            lane: {
              url: `${APP}${ROUTE}`,
              title: PRIVATE,
              note: PRIVATE,
              sentSessionId: null,
            },
          }
        : {}),
    }),
  );
  if (kept === null) throw new Error('the picture was not kept');
  return kept.id;
}

function route(verdict: RoutePictureVerdict['verdict'], steps?: RoutePictureVerdict['steps']) {
  return (afterId: TaskScreenId): RoutePictureVerdict => ({
    route: ROUTE,
    viewport: VIEWPORT,
    theme: THEME,
    verdict,
    beforeId: null,
    afterId,
    reason: PRIVATE,
    pixels: 3,
    clusters: 1,
    ...(steps === undefined ? {} : { steps }),
  });
}

function verdictOf(taskId: TaskId, afterId: TaskScreenId, routes: ReturnType<typeof route>[]) {
  daemon.state.write((ctx) => {
    savePictureVerdict(ctx, { taskId, afterId, routes: routes.map((r) => r(afterId)) });
  });
}

/** A run of the task whose QA step finished with `answer`, having reported `routes`. */
function runWith(taskId: TaskId, answer: PageAnswer, routes: string[]): WorkstreamId {
  return daemon.state.write((ctx) => {
    const run = insertWorkstream(ctx, taskId, {
      first: { model: 'claude-sonnet-5-5', effort: 'medium' },
    }).id;
    const qa = WorkstreamStep.parse({
      role: 'qa',
      personaId: null,
      personaName: 'QA',
      tools: 'read_only',
      profileId: null,
      model: 'claude-sonnet-5-5',
      effort: 'medium',
      need: 50,
      reason: PRIVATE,
      overBudget: false,
      pinned: false,
      status: 'done',
      attempts: 0,
      startedAt: ctx.now,
      sessionFloor: 0,
      result: {
        summary: `Checked ${PRIVATE}.`,
        verdict: 'approve',
        sessionId: mintId('Session'),
        at: ctx.now,
        pageAnswer: answer,
      },
    });
    // Ended at once, so no lane ever starts it while the reads are watched.
    transitionWorkstream(ctx, run, {
      to: WorkstreamState.Cancelled,
      fence: null,
      patch: { steps: [qa] },
    });
    insertTaskPageReports(ctx, { taskId, workstreamId: run, turnId: null, routes });
    return run;
  });
}

const Ran = z.object({ code: z.number(), stdout: z.string(), stderr: z.string() });

/** The bundled CLI; never synchronous, which would stop the daemon in this process from answering. */
async function cli(...args: string[]) {
  return cliAt(home.path, ...args);
}

/** The bundled CLI under `homeDir`, whose app directory says which app it reads. */
async function cliAt(homeDir: string, ...args: string[]) {
  try {
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      [join(shipped.path, 'tendb.mjs'), ...args],
      { cwd: homeDir, env: { HOME: homeDir, PATH: process.env['PATH'] } },
    );
    return { code: 0, stdout, stderr };
  } catch (e) {
    return Ran.parse(e);
  }
}

/** A GET with the skill's own token, as the CLI sends it. */
async function asSkill(path: string) {
  const res = await fetch(`${daemon.url}${path}`, {
    headers: { authorization: `Bearer ${skillToken}`, 'x-10db-answerer': 'agent' },
  });
  return { status: res.status, text: await res.text() };
}

/** The summary both ways, checked to agree and to carry nothing private; readAt is left out of what it answers. */
async function summaryOf(taskId: TaskId) {
  const http = await asSkill(`/tasks/${taskId}/picture-summary`);
  const ran = await cli('pictures', taskId);
  for (const text of [http.text, ran.stdout, ran.stderr]) expect(text).not.toContain('PRIVATE');
  expect(http.status).toBe(200);
  expect(ran).toMatchObject({ code: 0, stderr: '' });
  const fromHttp = TaskPictureSummary.parse(JSON.parse(http.text));
  const fromCli = TaskPictureSummary.parse(JSON.parse(ran.stdout));
  const { readAt: _http, ...seen } = fromHttp;
  const { readAt: _cli, ...printed } = fromCli;
  expect(printed).toEqual(seen);
  expect(seen.taskId).toBe(taskId);
  expect(seen.limitations).toEqual(PICTURE_SUMMARY_LIMITATIONS);
  return seen;
}

const NONE = { state: 'none' } as const;
const empty = { befores: 0, afters: 0, reportedRoutes: null, qaAnswer: null };
const counts = (c: Partial<Record<'same' | 'changed' | 'after_only' | 'unsettled', number>>) => ({
  same: 0,
  changed: 0,
  after_only: 0,
  unsettled: 0,
  ...c,
});
const plain = { failure: null, failedStep: null };

describe('10db-task pictures, bundled, against the real daemon', () => {
  // Value: protects=an agent reads what a task's pictures and replays actually came to, and a newer after never
  // shows an older verdict; fails_when=the summary reads an older verdict as current, calls a legacy after
  // compared, mixes tasks, or lets a route, title, reason or note out over HTTP or the CLI;
  // why_new=permissions (agent-skill access, a new route the skill's token reaches); no_claim=the stored rows
  // are planted, so the capture that writes them is not exercised.
  it("reads each task's recorded pictures, current verdict and outlook as counts and categories", async () => {
    const project = await createProject('demo', APP);
    const fresh = await createTask(project, 'fresh');
    const beforeOnly = await createTask(project, 'before only');
    const lone = await createTask(project, 'lone after');
    const replayed = await createTask(project, 'replayed');
    const pending = await createTask(project, 'pending');
    const legacy = await createTask(project, 'legacy');
    const unchanged = await createTask(project, 'unchanged');
    const waived = await createTask(project, 'waived');
    // A project with no app address: its outlook is of the project now, not of anything a task recorded.
    const bare = await createProject('bare', null);
    const elsewhere = await createTask(bare, 'elsewhere');

    screen(beforeOnly.id, ScreenKind.Before);
    // A lane's own picture holds a title and note, and is no before or after.
    screen(beforeOnly.id, ScreenKind.Lane);

    verdictOf(lone.id, screen(lone.id, ScreenKind.After), [route('after_only', null)]);

    screen(replayed.id, ScreenKind.Before);
    verdictOf(replayed.id, screen(replayed.id, ScreenKind.After), [
      route('changed', { shown: true, failedStep: null, why: null }),
      route('same', { shown: false, failedStep: 2, why: StoryFailure.NoMatch }),
      route('unsettled'),
    ]);

    // An after newer than the one its verdict was made for: it waits for its own.
    screen(pending.id, ScreenKind.Before);
    verdictOf(pending.id, screen(pending.id, ScreenKind.After), [route('changed', null)]);
    screen(pending.id, ScreenKind.After);

    // A newer after taken before verdicts existed is never called compared.
    verdictOf(legacy.id, screen(legacy.id, ScreenKind.After), [route('changed', null)]);
    screen(legacy.id, ScreenKind.After, null);

    runWith(unchanged.id, PageAnswer.Unchanged, [ROUTE, ROUTE, '/settings']);
    runWith(waived.id, PageAnswer.Waived, []);

    const seq = latestEventSeq(daemon.state.db);
    const tasks = [
      fresh,
      beforeOnly,
      lone,
      replayed,
      pending,
      legacy,
      unchanged,
      waived,
      elsewhere,
    ];
    const kept = tasks.map((t) => listTaskScreens(daemon.state.db, t.id).length);

    const noPage = { state: 'none', cause: 'names_no_page', projectWide: false };
    const recorded = { state: 'none', cause: 'after_recorded', projectWide: false };
    expect(await summaryOf(fresh.id)).toMatchObject({
      projectId: project.id,
      recorded: empty,
      verdict: NONE,
      outlook: noPage,
    });
    expect(await summaryOf(beforeOnly.id)).toMatchObject({
      recorded: { ...empty, befores: 1 },
      verdict: NONE,
      outlook: noPage,
    });
    expect(await summaryOf(lone.id)).toMatchObject({
      recorded: { ...empty, afters: 1 },
      verdict: {
        state: 'current',
        counts: counts({ after_only: 1 }),
        routes: [{ verdict: 'after_only', story: 'none', ...plain }],
      },
      outlook: recorded,
    });
    expect(await summaryOf(replayed.id)).toMatchObject({
      recorded: { ...empty, befores: 1, afters: 1 },
      verdict: {
        state: 'current',
        counts: counts({ changed: 1, same: 1, unsettled: 1 }),
        routes: [
          { verdict: 'changed', story: 'shown', ...plain },
          { verdict: 'same', story: 'failed', failure: StoryFailure.NoMatch, failedStep: 2 },
          { verdict: 'unsettled', story: 'not_recorded', ...plain },
        ],
      },
    });
    expect(await summaryOf(pending.id)).toMatchObject({
      recorded: { ...empty, befores: 1, afters: 2 },
      verdict: { state: 'pending' },
    });
    expect(await summaryOf(legacy.id)).toMatchObject({
      recorded: { ...empty, afters: 2 },
      verdict: { state: 'legacy_unjudged' },
    });
    expect(await summaryOf(unchanged.id)).toMatchObject({
      recorded: { ...empty, reportedRoutes: 2, qaAnswer: 'unchanged' },
      verdict: NONE,
    });
    expect(await summaryOf(waived.id)).toMatchObject({
      recorded: { ...empty, reportedRoutes: 0, qaAnswer: 'waived' },
      verdict: NONE,
    });

    expect(await summaryOf(elsewhere.id)).toMatchObject({
      projectId: bare.id,
      recorded: empty,
      verdict: NONE,
      outlook: { state: 'none', cause: 'no_app_address', projectWide: true },
    });

    // Reading changed nothing and asked the browser for nothing.
    expect(tasks.map((t) => listTaskScreens(daemon.state.db, t.id).length)).toEqual(kept);
    // A project's onboarding runs on its own after it is made, so only events about these tasks or their pictures
    // count against the reads.
    const read = new Set<string>(tasks.map((t) => t.id));
    const touched = listEventsAfter(daemon.state.db, seq, 1000).filter(
      (e) =>
        read.has(e.entityId) ||
        e.type === EventType.TaskScreenAdded ||
        Object.values(e.data).some((v) => typeof v === 'string' && read.has(v)),
    );
    expect(touched).toEqual([]);
    expect({ shots: cam.shots, stories: cam.stories, signIns: cam.signIns }).toEqual({
      shots: [],
      stories: [],
      signIns: [],
    });
  });

  // Value: protects=an agent reads a memory refusal as its own cause through the built command, in one GET;
  // fails_when=the bundle's contract rejects the cause, or the command reads anything else; why_new=escaped bug
  // (a memory refusal read as a generic capture failure); no_claim=a stand-in app answers, since this daemon
  // captures nothing; worktree-ship.test.ts covers how the cause is chosen.
  it('prints a memory refusal as its own cause', async () => {
    const taskId = mintId('Task');
    const refused = {
      format: 1,
      taskId,
      projectId: mintId('Project'),
      readAt: PAGE_TIME,
      recorded: empty,
      verdict: NONE,
      outlook: { state: 'skipped', cause: 'memory_refused', projectWide: false },
      limitations: PICTURE_SUMMARY_LIMITATIONS,
    };
    const asked: string[] = [];
    const app = createServer((req, res) => {
      asked.push(`${req.method ?? ''} ${req.url ?? ''}`);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(refused));
    });
    const other = tempDir('pictures stand-in');
    try {
      await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve));
      const { port } = z.object({ port: z.int() }).parse(app.address());
      const appDir = join(other.path, 'Library', 'Application Support', '10db');
      mkdirSync(appDir, { recursive: true });
      writeFileSync(join(appDir, 'daemon.json'), JSON.stringify({ port }));
      writeFileSync(join(appDir, AGENT_SKILL_TOKEN_FILE), 'stand-in');

      const ran = await cliAt(other.path, 'pictures', taskId);

      expect(ran).toMatchObject({ code: 0, stderr: '' });
      expect(JSON.parse(ran.stdout)).toEqual(refused);
      expect(asked).toEqual([`GET /tasks/${taskId}/picture-summary`]);
    } finally {
      app.close();
      other.cleanup();
    }
  });

  // Value: protects=the skill's token reaches the summary alone, never a task's raw pictures, and an error never
  // echoes what was asked; fails_when=a raw screen, design-check or project-pictures route opens to the skill, or
  // the summary's or the CLI's refusals carry the ID, a message or a server body; why_new=permissions
  // (agent-skill access); no_claim=the builder's own token is not exercised here.
  it('refuses the skill every raw picture route and answers bad IDs in fixed words', async () => {
    const project = await createProject('refusals', APP);
    const task = await createTask(project, 'pictured');
    const shot = screen(task.id, ScreenKind.After);
    const refusal = JSON.stringify(AGENT_SKILL_REFUSAL);
    for (const path of [
      `/tasks/${task.id}/screens`,
      '/tasks/not-an-id/screens',
      `/screens/${shot}`,
      '/screens/bogus',
      `/tasks/${task.id}/design-checks`,
      `/projects/${project.id}/pictures`,
    ])
      expect(await asSkill(path), path).toEqual({ status: 403, text: refusal });

    expect(await asSkill(`/tasks/${PRIVATE}/picture-summary`)).toEqual({
      status: 400,
      text: JSON.stringify({ error: 'invalid' }),
    });
    const unknown = mintId('Task');
    expect(await asSkill(`/tasks/${unknown}/picture-summary`)).toEqual({
      status: 404,
      text: JSON.stringify({ error: 'not_found' }),
    });

    const usage = 'usage: pictures <taskId>';
    for (const args of [
      [PRIVATE],
      [],
      [task.id, PRIVATE],
      [task.id, '--json'],
      [`${PRIVATE}-tsk`],
    ]) {
      const ran = await cli('pictures', ...args);
      expect(ran, args.join(' ')).toEqual({ code: 1, stdout: '', stderr: `${usage}\n` });
    }
    expect(await cli('pictures', unknown)).toEqual({
      code: 1,
      stdout: '',
      stderr: 'No task has that ID.\n',
    });
    const help = await cli('help', 'pictures');
    expect(help).toMatchObject({ code: 0, stderr: '' });
    expect(help.stdout).toContain('pictures <taskId>');
    expect((await cli('help')).stdout).toContain("a task's recorded pictures");
  });
});
