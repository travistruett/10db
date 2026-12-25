import type { PassId, ProjectId } from '@10db/contracts';
import {
  ANSWERER_HEADER,
  Answerer,
  AppUrl,
  EventType,
  InboxItemDto,
  PassCopyState,
  VerifyStep,
  PassOpenedDto,
  PicturesStatusDto,
  ProjectDto,
  SAVE_DEV_LOGIN_TOOL,
  SignInCheckDto,
  SignInSetupChoice,
  TaskDto,
  TaskScreensDto,
} from '@10db/contracts';
import { getPass, getProject, latestEventSeq, patchPassCopy } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
import { freePort } from '../src/preview';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { startDaemonWithProfiles } from './daemon-with-profiles';
import { FakeCamera } from './fake-camera';
import { createTempRepo, tempDir, waitFor, waitForAsync, type TempDir } from './fixtures';
import { pngOfSize } from './png';

// Workbench spec §10, §11, §13: a daemon with a fake browser takes a task's pictures, serves them to the
// Workbench and the drawer by id, and says how its browser and sign-in stand. A task in Your folder gets
// its before ahead of its first edit and its after once done.

// A port nothing listens on, so a check of the app that is meant to find it down does: a fixed one is held by
// OrbStack on some Macs.
const APP = `http://localhost:${String(await freePort(null))}`;
const PEOPLE = {
  name: 'people',
  globs: ['src/people/**'],
  role: 'page' as const,
  route: '/people',
};

let data: TempDir;
let repo: TempDir;
let worktrees: TempDir;
let daemon: RunningDaemon;
let cam: FakeCamera;
let adapter: FakeAdapter;
/** The dev login the sign-in setup task's lane writes once the test lets it. */
const WORKING_LOGIN = `echo ${APP}/people?token=abc`;
/** The event log's head as each shot was asked. */
let shotAtSeq: number[];

beforeEach(async () => {
  data = tempDir('pictures api');
  repo = createTempRepo();
  worktrees = tempDir('pictures worktrees');
  cam = new FakeCamera();
  shotAtSeq = [];
  cam.onShoot = () => {
    shotAtSeq.push(latestEventSeq(daemon.state.db));
  };
  daemon = await startDaemon();
});
/** The daemon on the test's data dir, with the fake browser; called again for a restart. */
function startDaemon(): Promise<RunningDaemon> {
  adapter = new FakeAdapter({
    "10db's pictures can sign in to demo": [
      [
        { do: 'consume' },
        { do: 'mcp', tool: SAVE_DEV_LOGIN_TOOL, args: { command: 'echo x; exit 3' } },
        // It would sign in, but for the real person's email it names.
        {
          do: 'mcp',
          tool: SAVE_DEV_LOGIN_TOOL,
          args: { command: `echo ${APP}/people?as=ops@ampsio.com` },
        },
        { do: 'await_signal', name: 'save-working' },
        { do: 'mcp', tool: SAVE_DEV_LOGIN_TOOL, args: { command: WORKING_LOGIN } },
        { do: 'turn_complete' },
      ],
    ],
    // A project whose app runs in copies: the lane's dev login is proven in a copy of its commit.
    "10db's pictures can sign in to shop": [
      [
        { do: 'consume' },
        { do: 'mcp', tool: SAVE_DEV_LOGIN_TOOL, args: { command: WORKING_LOGIN } },
        { do: 'turn_complete' },
      ],
    ],
    'People: UI work': [[{ do: 'consume' }, { do: 'await_message', contains: 'never sent' }]],
    'People: tidy': [
      [
        {
          do: 'tool',
          toolName: 'Write',
          input: { file_path: 'src/people/page.tsx', content: 'tidy\n' },
        },
        {
          do: 'mcp',
          tool: 'commit',
          args: {
            opId: 'op-pictures-01',
            paths: ['src/people/page.tsx'],
            message: 'Tidy people',
          },
        },
        { do: 'turn_complete' },
      ],
    ],
  });
  return startDaemonWithProfiles({
    sandbox: null,
    dataDir: data.path,
    port: 0,
    adapter,
    logLevel: 'warn',
    caffeinate: () => null,
    watch: false,
    worktreeRoot: worktrees.path,
    pictures: { kind: 'given', camera: cam, prepare: () => undefined },
  });
}

afterEach(async () => {
  await daemon.stop();
  repo.cleanup();
  worktrees.cleanup();
  data.cleanup();
});

const api = () => apiClient(daemon.url, daemon.token);
const get = (path: string) =>
  fetch(`${daemon.url}${path}`, {
    headers: { Authorization: `Bearer ${daemon.token}`, [ANSWERER_HEADER]: Answerer.Builder },
  });

async function project(more: Record<string, unknown> = {}): Promise<ProjectDto> {
  const made = await api().post('/projects', ProjectDto, {
    name: 'demo',
    repoPath: repo.path,
    gateCommand: 'test -d src',
    workspaceMode: 'shared',
    areas: [PEOPLE, { name: 'src', globs: ['src/**'], role: 'shared' }],
    ...more,
  });
  return api().patch(`/projects/${made.id}`, ProjectDto, { appUrl: APP });
}

const COPY_APP = 'http://127.0.0.1:8801';

/** A pass page is shot only at its own copy's app, so the copy comes up with one. */
function copyReady(passId: PassId, projectId: ProjectId): void {
  daemon.state.write((ctx) => {
    patchPassCopy(ctx, passId, {
      state: PassCopyState.Ready,
      appUrl: AppUrl.parse(COPY_APP),
      verdict: {
        failed: VerifyStep.PageNotFound,
        route: '/settings',
        elapsedMs: 3,
        at: daemon.state.now(),
        problem: null,
        sha: null,
        exitCode: null,
        tail: '',
      },
    });
    ctx.emit({
      type: EventType.PassChanged,
      entityType: 'pass',
      entityId: passId,
      data: { projectId },
    });
  });
}

describe("a task's pictures over HTTP", () => {
  it('lists them, serves one as a private PNG, and answers 404 once it is pruned', async () => {
    const p = await project();
    // The pass serves its own app. A missing Settings page must not stop the People picture.
    await api().patch(`/projects/${p.id}`, ProjectDto, { appUrl: null });
    const task = await api().post(`/projects/${p.id}/tasks`, TaskDto, {
      title: 'People: UI work',
      acceptanceCriteria: ['x'],
      areas: ['people'],
    });
    const opened = await api().post(`/projects/${p.id}/passes`, PassOpenedDto, {
      name: 'Polish',
      taskIds: [task.id],
    });
    await waitFor(
      () => getPass(daemon.state.db, opened.pass.id).copy.state === PassCopyState.Ready,
    );
    copyReady(opened.pass.id, p.id);
    const listed = await waitForAsync(async () => {
      const screens = await api().get(`/tasks/${task.id}/screens`, TaskScreensDto);
      return screens.screens.length > 0 ? screens : undefined;
    });
    expect(listed).toMatchObject({ taskId: task.id, fromGoal: [] });
    expect(listed.screens.map((s) => [s.kind, s.route, s.width, s.height])).toEqual([
      ['before', '/people', 1440, 900],
    ]);
    expect(cam.shots.at(-1)).toMatchObject({ appUrl: COPY_APP, route: '/people' });
    const id = listed.screens[0]?.id ?? '';

    const res = await get(`/screens/${id}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(pngOfSize(1440, 900, 1));

    daemon.state.db.$client
      .prepare('UPDATE task_screens SET pruned_at = ? WHERE task_id = ?')
      .run(daemon.state.now(), task.id);
    expect((await get(`/screens/${id}`)).status).toBe(404);
    expect((await api().get(`/tasks/${task.id}/screens`, TaskScreensDto)).screens).toEqual([]);
  });

  it("says how the project's browser and sign-in stand", async () => {
    const p = await project();
    expect(await api().get(`/projects/${p.id}/pictures`, PicturesStatusDto)).toEqual({
      browser: { state: 'ready', problem: null },
      signIn: null,
    });
  });
});

// Value: protects=the sign-in check masks secrets, runs only against the project's own address, and
// raises one card per project that the next success withdraws; fails_when=a token reaches output or a
// card, a foreign address is signed in to, or a failure raises a second card;
// why_new=core: secrets and the one-card-per-project rule; no_claim=a real project's login works.
describe("a project's sign-in check", () => {
  const signInCards = async () =>
    (await api().get('/inbox?state=OPEN', z.array(InboxItemDto))).filter((i) =>
      i.title.includes("can't sign in"),
    );
  const check = (id: string) =>
    api().post(`/projects/${id}/pictures/sign-in-check`, SignInCheckDto, {});
  const setLogin = (id: string, devLoginCommand: string) =>
    api().patch(`/projects/${id}`, ProjectDto, { devLoginCommand });

  it('loads the first routed page signed in, and a failure raises one card that the next success withdraws', async () => {
    const p = await project();
    await setLogin(p.id, `echo ${APP}/people?token=secret123456789 boom; exit 3`);
    const failed = await check(p.id);
    expect(failed).toMatchObject({ state: 'failed', exitCode: 3, picture: null });
    expect(failed.output).not.toContain('secret123456789');
    await check(p.id);
    expect(await signInCards()).toHaveLength(1);
    expect(cam.signIns).toEqual([]);

    // A changed command is checked by itself: the card goes once it signs in. It is told the address
    // it signs in on.
    await setLogin(p.id, `test "$TENDB_APP_URL" = "${APP}" && echo ${APP}/people?token=abc`);
    await waitForAsync(async () => ((await signInCards()).length === 0 ? true : undefined));
    const ok = await check(p.id);
    expect(ok).toMatchObject({ state: 'signed_in', problem: null, route: '/people' });
    expect(ok.picture).toBe(pngOfSize(1440, 900, 1).toString('base64'));
    expect(cam.shots.at(-1)).toMatchObject({ appUrl: APP, route: '/people' });
  });

  it('offers a project with no dev login a setup task, and saves only a command that signs in', async () => {
    const p = await project({ defaultRigor: 'light' });
    const offer = await waitForAsync(async () =>
      (await api().get('/inbox?state=OPEN', z.array(InboxItemDto))).find(
        (i) => i.projectId === p.id && i.options.some((o) => o.label === SignInSetupChoice.SetUp),
      ),
    );
    await api().post(`/inbox/${offer.id}/answer`, InboxItemDto, {
      choice: SignInSetupChoice.SetUp,
    });

    // A command that fails its check, and one naming a real person's email, are not saved.
    await waitFor(() =>
      adapter.observations.filter((o) => o.kind === 'mcp_result').length === 2 ? true : undefined,
    );
    expect(getProject(daemon.state.db, p.id).devLoginCommand).toBeNull();
    expect(cam.signIns).toEqual([]);

    adapter.signal('save-working');
    await waitFor(() =>
      getProject(daemon.state.db, p.id).devLoginCommand === WORKING_LOGIN ? true : undefined,
    );
    // Once the saved command signs in, the project's one sign-in card is gone. With no start command
    // to run in a copy, one card says the sign-in is proven only at the folder's app.
    const left = await waitForAsync(async () => {
      const cards = (await api().get('/inbox?state=OPEN', z.array(InboxItemDto))).filter(
        (i) => i.projectId === p.id && i.title.includes('sign'),
      );
      return cards.length === 1 ? cards : undefined;
    });
    expect(left[0]?.title).toBe("demo's sign-in isn't proven in a copy yet");
    expect(left[0]?.body).toContain('no App Start Command');
  });

  it("proves a setup task's dev login in a copy of its commit, and an ended setup says what failed", async () => {
    const p = await project({ name: 'shop', defaultRigor: 'light' });
    await api().patch(`/projects/${p.id}`, ProjectDto, {
      appStartCommand: 'echo no app in this copy; exit 4',
      copiesRunApp: true,
    });
    const offer = await waitForAsync(async () =>
      (await api().get('/inbox?state=OPEN', z.array(InboxItemDto))).find(
        (i) => i.projectId === p.id && i.options.some((o) => o.label === SignInSetupChoice.SetUp),
      ),
    );
    await api().post(`/inbox/${offer.id}/answer`, InboxItemDto, {
      choice: SignInSetupChoice.SetUp,
    });

    // The command would sign in at the folder's app, but the copy's app never started: nothing is
    // saved, and once the task's run ends the card says what failed and offers the setup again.
    const ended = await waitForAsync(async () =>
      (await api().get('/inbox?state=OPEN', z.array(InboxItemDto))).find(
        (i) => i.projectId === p.id && i.title.startsWith("Setting up shop's sign-in did not work"),
      ),
    );
    expect(ended.body).toContain('no app in this copy');
    expect(ended.body).toContain('start');
    expect(ended.options.map((o) => o.label)).toContain(SignInSetupChoice.SetUp);
    expect(getProject(daemon.state.db, p.id).devLoginCommand).toBeNull();
    expect(cam.signIns).toEqual([]);
  });

  it("never runs against an address that is not the project's own", async () => {
    const p = await project();
    // A command that prints another host's address, or the daemon's own port, is not signed in at.
    await setLogin(p.id, `echo http://localhost:${new URL(daemon.url).port}/people`);
    expect(await check(p.id)).toMatchObject({ state: 'failed', picture: null });
    await setLogin(p.id, 'echo http://elsewhere.example/people');
    expect(await check(p.id)).toMatchObject({ state: 'failed', picture: null });
    expect(cam.signIns).toEqual([]);
    expect(cam.shots).toEqual([]);
  });
});
