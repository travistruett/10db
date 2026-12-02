import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ConversationItemAuthor,
  ConversationItemKind,
  SignInCheckState,
  ToolCallKind,
  ToolCallStatus,
  type PassId,
  type ProjectInput,
  type TaskId,
  type ToolCallView,
} from '@10db/contracts';
import {
  getPass,
  ensureTaskConversation,
  getProject,
  insertItem,
  openCopySetupTasks,
  patchProject,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { waitFor } from '../../test/fixtures';
import {
  createPassCopyRuns,
  openPass,
  type CopyTeardown,
  type PassCopyDeps,
  type PutBackKeptWork,
} from '../delivery';
import { silentLogger } from '../log';
import { createSignedInLoad, ShotOutcome, uncheckedReport, type Shot } from '../pictures';
import type { GateRunner } from '../verify';
import { createCopySetup } from './copy-setup';
import { saveCopySetupTool } from './tools';

// The setup session hands commands over; only ones its own recorded Bash calls ran (and the lane's judge
// let run, exiting 0) are saved, and only once 10db has started the app itself in a restored copy.

const PAGES: Partial<ProjectInput> = {
  areas: [
    { name: 'settings', globs: ['src/settings/**'], role: 'page', route: '/settings' },
    { name: 'src', globs: ['src/**'], role: 'shared' },
  ],
};
const APP = 'make up PORT=$PORT';
const DOWN = 'make down NAME=$TENDB_COPY_ID';
const nothingKept: PutBackKeptWork = () => Promise.resolve({ applied: [], left: [] });
const ADDRESS = 'http://127.0.0.1:43210';
const TOKEN_PATH = '/auth/dev-login/token';
/** A dev login that signs in to the builder's own app wherever it runs, as Ampsio's did. */
const SHARED_LOGIN = 'docker exec -i amps-backend-1 python manage.py dev_login pics@example.test';
/** The same login made to sign in to the copy's own backend when TENDB_COPY_ID is set. */
const COPY_LOGIN =
  'if [ -n "${TENDB_COPY_ID:-}" ]; then docker exec -i "amps-web-$TENDB_COPY_ID" python manage.py dev_login pics@example.test; else ' +
  SHARED_LOGIN +
  '; fi';

/** What each command prints when the gate runs it: a dev login its sign-in address, any other the app's. */
const PRINTS: Record<string, string> = {
  [SHARED_LOGIN]: `http://localhost:8800${TOKEN_PATH}`,
  [COPY_LOGIN]: `${ADDRESS}${TOKEN_PATH}`,
};

/** The browser's load of a page, signed in: the boundary of the pictures browser. */
const CLEAN_SHOT: Shot = {
  outcome: ShotOutcome.Clean,
  png: null,
  width: 1440,
  height: 900,
  landedUrl: `${ADDRESS}/settings`,
  overlayText: null,
  reason: null,
  cameraFailed: false,
  settled: true,
  settleReason: null,
  motionCells: [],
  fullPng: null,
  ariaText: null,
  liveBoxes: [],
};

let h: DeliveryHarness;
afterEach(() => {
  h.close();
});

/** The recorded call of a Bash command, as each provider's adapter records it. */
function bash(
  harnessTool: string,
  command: string,
  exitCode: number,
  n: number,
  raw = false,
): ToolCallView {
  return {
    id: `call-${String(n)}`,
    harnessTool,
    status: exitCode === 0 ? ToolCallStatus.Done : ToolCallStatus.Failed,
    title: command.slice(0, 100),
    startedAt: new Date(Date.UTC(2026, 10, 30, 12, 0, n)).toISOString(),
    durationMs: 10,
    parentId: null,
    refusal: null,
    deniedBy: null,
    limit: null,
    soft: null,
    kind: ToolCallKind.Command,
    // Codex records the shell it ran the script under; Claude records the script.
    command: harnessTool === 'Bash' || raw ? command : `/bin/zsh -lc '${command}'`,
    cwd: null,
    outputTail: '',
    outputBytes: 0,
    exitCode,
  };
}

interface World {
  readonly passId: PassId;
  readonly taskId: TaskId;
  readonly setup: ReturnType<typeof createCopySetup>;
  readonly teardowns: string[];
  /** True when the app command's run found the session's scratch file already gone from the copy. */
  readonly appRunSawReset: () => boolean | null;
  readonly folder: string;
  record(calls: readonly ToolCallView[]): void;
}

/** Opens a pass whose app needs a setup, and waits until the session's task stands. */
async function startSetup(
  project: Partial<ProjectInput>,
  status: number,
  /** What the check of a dev login at the project's own address finds. */
  shared: SignInCheckState = SignInCheckState.SignedIn,
  devLoginCommand: string | null = null,
): Promise<World> {
  h = createDeliveryHarness({ ...PAGES, ...project });
  if (devLoginCommand !== null)
    h.state.write((w) => patchProject(w, h.project.id, { devLoginCommand }));
  const task = h.addTask('Settings: UI work', { areas: ['settings'] });
  const teardowns: string[] = [];
  let sawReset: boolean | null = null;
  let folderOf = '';
  const teardown: CopyTeardown = {
    run: (input) => {
      teardowns.push(input.command);
      return Promise.resolve({
        exitCode: 0,
        durationMs: 1,
        tail: '',
        logPath: '',
        timedOut: false,
        aborted: false,
        blockedHosts: [],
      });
    },
  };
  // The child-process boundary: the copy app command's run prints the address it serves at.
  const gate: GateRunner = {
    run: (request) => {
      sawReset = !existsSync(join(folderOf, 'session-scratch.txt'));
      writeFileSync(request.logPath, `${PRINTS[request.command] ?? ADDRESS}\n`);
      return Promise.resolve({
        exitCode: 0,
        durationMs: 1,
        tail: '',
        logPath: request.logPath,
        timedOut: false,
        aborted: false,
        blockedHosts: [],
      });
    },
  };
  // The pictures browser's boundary: it signs in at any address it is given and loads the page cleanly.
  const signIn = {
    gate,
    camera: { signIn: () => Promise.resolve({ cookies: [], origins: [] }) },
    dataDir: h.dataDir,
    now: () => Date.now(),
    sessionEnv: () => ({}),
    rules: () => [],
    checkouts: () => [],
  };
  const setup = createCopySetup({
    state: h.state,
    git: h.git,
    // The session's lane runs outside this test; stopping it has nothing to stop.
    runner: { cancel: () => Promise.resolve() },
    teardown,
    signIn,
    signedInLoad: createSignedInLoad({
      signIn,
      camera: { shoot: () => Promise.resolve(CLEAN_SHOT) },
      project: (projectId) => getProject(h.store.db, projectId),
    }),
    // The pictures service's own check at the project's address, which its own tests cover.
    checkDevLogin: () =>
      Promise.resolve(
        shared === SignInCheckState.SignedIn
          ? { ...uncheckedReport(new Date(), ''), state: shared, problem: null }
          : { ...uncheckedReport(new Date(), 'the page landed on a sign-in'), state: shared },
      ),
    daemonPort: () => 1,
    onWorkQueued: () => undefined,
    clock: h.ctx.clock,
    logger: silentLogger,
    statusAt: () => Promise.resolve(status),
    freePort: () => Promise.resolve(43210),
    timing: { watchEveryMs: 20, healthWithinMs: 0, probeEveryMs: 1 },
  });
  let starts = 0;
  const copyDeps: PassCopyDeps = {
    apps: {
      ensure: () =>
        Promise.resolve(
          starts++ === 0
            ? { up: false, stack: true, problem: 'its pages need a stack', tried: [], tail: '' }
            : { up: true, appUrl: null },
        ),
      restart: () => Promise.resolve(),
      stop: () => Promise.resolve(),
      address: () => null,
    },
    setup,
  };
  const opened = await openPass(
    h.ctx,
    { projectId: h.project.id, name: 'Polish pages', taskIds: [task.id] },
    { leaseMs: 60_000, putBack: nothingKept, copies: createPassCopyRuns(h.ctx, copyDeps) },
  );
  const passId = opened.pass.id;
  await waitFor(() => openCopySetupTasks(h.store.db, passId).length === 1);
  const taskId = openCopySetupTasks(h.store.db, passId)[0];
  if (taskId === undefined) throw new Error('no setup task');
  folderOf = getPass(h.store.db, passId).copy.folder ?? '';
  // What the session wrote in the copy, which must not outlive it.
  writeFileSync(join(folderOf, 'session-scratch.txt'), 'made by the session\n');
  return {
    passId,
    taskId,
    setup,
    teardowns,
    appRunSawReset: () => sawReset,
    folder: folderOf,
    record(calls) {
      h.state.write((w) => {
        const conversation = ensureTaskConversation(w, taskId);
        for (const call of calls)
          insertItem(w, conversation.id, {
            author: ConversationItemAuthor.Agent,
            kind: ConversationItemKind.ToolCall,
            body: call,
          });
      });
    },
  };
}

const HANDED = { appCommand: APP, teardownCommand: DOWN };

describe.each([
  ['Claude', 'Bash'],
  ['Codex', 'command'],
])("a %s session's hand-over", (_provider, tool) => {
  it('is saved only for commands it ran, and only after the copy is reset and 10db started the app', async () => {
    const world = await startSetup({ copyTeardownCommand: 'make mine' }, 200);
    const save = saveCopySetupTool(world.setup, world.taskId);

    // Nothing ran yet: refused, nothing saved, the session goes on.
    expect(save.run(HANDED)).toContain('Not saved');
    expect(getProject(h.store.db, h.project.id).copyAppCommand).toBeNull();

    // A shell line with more after its quoted script is not that script: its tail is not what ran.
    world.record([bash(tool, "sh -c 'make up' && echo 'x'", 0, 9, true)]);
    expect(
      save.run({ appCommand: "make up' && echo 'x", teardownCommand: "make up' && echo 'x" }),
    ).toContain('Not saved');

    // The app command ran, but the teardown never did.
    world.record([bash(tool, APP, 0, 1)]);
    expect(save.run(HANDED)).toContain('teardownCommand');

    world.record([bash(tool, DOWN, 0, 2), bash(tool, APP, 0, 3)]);
    expect(save.run(HANDED)).toContain('10db has your commands');
    await waitFor(() => getPass(h.store.db, world.passId).copy.state === 'ready');

    const project = getProject(h.store.db, h.project.id);
    expect(project.copyAppCommand).toBe(APP);
    // The builder's own teardown stays; the session's is only the pass's.
    expect(project.copyTeardownCommand).toBe('make mine');
    expect(world.appRunSawReset()).toBe(true);
    expect(world.teardowns).toContain(DOWN);
  });

  it('saves nothing when 10db finds the app does not answer in the fresh copy', async () => {
    const world = await startSetup({}, 503);
    world.record([bash(tool, DOWN, 0, 1), bash(tool, APP, 0, 2)]);

    expect(saveCopySetupTool(world.setup, world.taskId).run(HANDED)).toContain('10db has');
    await waitFor(() => getPass(h.store.db, world.passId).copy.state === 'failed');

    expect(getPass(h.store.db, world.passId).copy).toMatchObject({ failedStep: 'setup' });
    const project = getProject(h.store.db, h.project.id);
    expect(project.copyAppCommand).toBeNull();
    expect(project.copyTeardownCommand).toBeNull();
    expect(existsSync(join(world.folder, 'session-scratch.txt'))).toBe(false);
  });
});

// Value: protects=a pass copy is saved only once the project's dev login signs in to the copy's own app, and a
// dev login the setup changed is saved only when it also still signs in at the project's own address;
// fails_when=a setup saves commands whose copy sends the builder to a sign-in, or saves a changed dev login
// that breaks the Board's pictures; why_new=escaped bug (an Ampsio pass's copy failed after its setup was
// saved: its dev login printed an address on the shared app, reported only as "send the dev login back to a
// sign-in"); no_claim=a real browser signs in, or the project's own sign-in check is right.
describe('a project with a dev login', () => {
  it("saves nothing when the dev login signs in to the builder's app, not the copy's, and says so", async () => {
    const world = await startSetup({}, 200, SignInCheckState.SignedIn, SHARED_LOGIN);
    world.record([bash('Bash', DOWN, 0, 1), bash('Bash', APP, 0, 2)]);

    expect(saveCopySetupTool(world.setup, world.taskId).run(HANDED)).toContain('10db has');
    await waitFor(() => getPass(h.store.db, world.passId).copy.state === 'failed');

    const copy = getPass(h.store.db, world.passId).copy;
    expect(copy.failedStep).toBe('setup');
    expect(copy.problem).toContain(
      `the dev login didn't sign in there: The dev login command printed an address on http://localhost:8800, not on ${ADDRESS}`,
    );
    expect(copy.problem).not.toContain(TOKEN_PATH);
    expect(getProject(h.store.db, h.project.id).copyAppCommand).toBeNull();
  });

  it.each([
    [SignInCheckState.SignedIn, 'ready', COPY_LOGIN],
    [SignInCheckState.Failed, 'failed', SHARED_LOGIN],
  ] as const)(
    "with the project's own address %s, a changed dev login that signs in to the copy leaves the pass %s",
    async (shared, state, saved) => {
      const world = await startSetup({}, 200, shared, SHARED_LOGIN);
      const save = saveCopySetupTool(world.setup, world.taskId);
      world.record([bash('Bash', DOWN, 0, 1), bash('Bash', APP, 0, 2)]);

      // A dev login it never ran, or one that signs in as a real person, is refused, the session goes on.
      expect(save.run({ ...HANDED, devLoginCommand: COPY_LOGIN })).toContain('devLoginCommand');
      const real = COPY_LOGIN.replaceAll('pics@example.test', 'pat@gmail.com');
      world.record([bash('Bash', real, 0, 3)]);
      expect(save.run({ ...HANDED, devLoginCommand: real })).toContain('pat@gmail.com');

      world.record([bash('Bash', COPY_LOGIN, 0, 4)]);
      expect(save.run({ ...HANDED, devLoginCommand: COPY_LOGIN })).toContain('10db has');
      await waitFor(() => getPass(h.store.db, world.passId).copy.state === state);

      const project = getProject(h.store.db, h.project.id);
      expect(project.devLoginCommand).toBe(saved);
      expect(project.copyAppCommand).toBe(state === 'ready' ? APP : null);
    },
  );
});
