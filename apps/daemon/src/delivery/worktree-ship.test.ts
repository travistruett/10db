import { copyAppRuntime } from '../../test/copy-app-runtime';
import { readAppPreviewHealth } from '../app-preview-health';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import {
  AppUrl,
  AreaRole,
  BuilderOwns,
  DecisionRule,
  DesignCheckPurpose,
  EventType,
  ScreenKind,
  StepRole,
  type BatchDto,
  type WorkstreamDto,
} from '@10db/contracts';
import {
  getAppSetting,
  getBatch,
  getCopyName,
  getPullRequestCopy,
  getTask,
  getWorkstream,
  hasTaskScreen,
  listPairedScreenRows,
  insertLocalCopy,
  insertTaskScreen,
  listInbox,
  listTasks,
  listWorkstreams,
  patchProject,
  ruleStats,
  setBatchNotice,
  setAppSetting,
  setTaskStatus,
  transitionBatch,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { branchOf, commitIn, onOrigin, opened, pathOf } from '../../test/delivery-worlds';
import { FakeCamera } from '../../test/fake-camera';
import { fakeSlack } from '../../test/fake-slack';
import { isolatedGitEnv, waitFor } from '../../test/fixtures';
import { noisePng } from '../../test/png';
import { ManualClock } from '../clock';
import { createGit, parseWorktreeList, type GitTrustError } from '../git';
import { createInboxService, decidedByBuilder } from '../inbox';
import { silentLogger } from '../log';
import { createSignInReporter, startPictures, writePicture, type Pictures } from '../pictures';
import { copyAppPort, recordedStacks, recordStacks } from '../sandbox';
import { createSlackClient } from '../slack';
import { retryWorkstream } from '../team';
import { createGateRunner, type GateResult } from '../verify';
import {
  batchCardFields,
  copyIdForBatch,
  createBaseUpdates,
  createBatchCardAnswers,
  createSlackPicturePost,
  createWorktreeCardAnswers,
  ensureWorktreeWhole,
  qaAppCommandFor,
  retireWorktree,
  type DeliveryContext,
} from './index';
import { baseConflictKey } from './cards';
import { retireCopy } from './copy-retire';
import { baseNotices } from './notices';
import { raise } from './context';
import { INSTALL_SUMMARY } from './worktree-dependencies';

/** A test that runs one batch per case in one repository takes as long as its cases together. */
const LOOP_TIMEOUT = 180_000;

let h: DeliveryHarness;
/** Where the gate writes the directory it ran in. */
let gateOut: string;
beforeEach(() => {
  // The tests settle work and move batches by hand, then ask the shipper themselves.
  h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
  gateOut = join(h.dataDir, 'gate-ran-in');
  gate('true');
});
afterEach(() => {
  h.close();
});

/** The project's gate: `check`, then the directory it ran in, written to `gateOut`. */
function gate(check: string): void {
  h.state.write((c) =>
    patchProject(c, h.project.id, { gateCommand: `${check} && pwd -P > '${gateOut}'` }),
  );
}

/** git in a directory, as a builder's terminal would run it. */
function gitIn(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-C', dir, ...args], { env: isolatedGitEnv(), stdio: 'pipe' })
    .toString()
    .trim();
}

/** Every worktree git lists for the main checkout, as real paths, the main checkout first. */
function worktreePaths(): string[] {
  return parseWorktreeList(
    execFileSync('git', ['-C', h.repo, 'worktree', 'list', '--porcelain', '-z'], {
      env: isolatedGitEnv(),
      stdio: 'pipe',
    }).toString(),
  ).map((e) => (existsSync(e.path) ? realpathSync(e.path) : e.path));
}

/**
 * A batch whose work finished and whose gate failed: what Retry starts from. `content` tells apart
 * the commits of several such batches in one test.
 */
async function failedAfterWork(
  content?: string,
): Promise<{ batch: BatchDto; ws: WorkstreamDto; head: string }> {
  const { batch, ws } = await opened(h);
  const head = await commitIn(h, batch, 'src/api/alpha.txt', content);
  h.settle(ws.id, 'DONE');
  h.state.write((c) =>
    transitionBatch(c, batch.id, { to: 'FAILED', patch: { failure: 'gate_failed' } }),
  );
  return { batch, ws, head };
}

/**
 * The delivery context with a git that holds no pins, as a daemon that lost a worktree's pin would
 * run: every read of a worktree under the root is refused as unpinned.
 */
function unpinned(): { ctx: DeliveryContext; refusals: GitTrustError[] } {
  const refusals: GitTrustError[] = [];
  const git = createGit({
    worktreeRoot: h.worktreeRoot,
    onRefused: (error) => refusals.push(error),
  });
  return { ctx: { ...h.ctx, git }, refusals };
}

/** Ignores these patterns in every worktree of the repository, with nothing to commit. */
function ignore(...patterns: string[]): void {
  writeFileSync(join(h.repo, '.git', 'info', 'exclude'), `${patterns.join('\n')}\n`);
}

/** Writes each file under `dir`, as a builder's hand or a build would. */
function write(dir: string, files: readonly string[]): void {
  for (const file of files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), 'local\n');
  }
}

/** What the builder sees of the main checkout. */
function mainCheckout() {
  return {
    head: h.git$('rev-parse', 'HEAD'),
    branch: h.git$('branch', '--show-current'),
    index: h.git$('ls-files', '-s'),
    status: h.git$('status', '--porcelain', '--untracked-files=all'),
    readme: readFileSync(join(h.repo, 'README.md'), 'utf8'),
  };
}

describe('shipping a worktree batch', () => {
  it('ships a worktree batch: gate in its worktree, its branch pushed, one PR titled after the task, the worktree removed and the main checkout untouched', async () => {
    // A lowercase title, so the PR title shows it unchanged after the prefix.
    const { batch, ws } = await opened(h, { title: 'add the alpha widget' });
    const wt = pathOf(batch);
    const head = await commitIn(h, batch, 'src/api/alpha.txt');
    h.state.write((c) => {
      setAppSetting(c, `checkout_pin.${batch.id}`, { kept: true });
      setAppSetting(c, `worktree_lockfile.${batch.id}`, 'a lockfile blob');
    });
    // The builder works on in the main checkout meanwhile: another branch, edits not committed.
    h.git$('switch', '-q', '-c', 'mine');
    writeFileSync(join(h.repo, 'README.md'), '# edited, not committed\n');
    writeFileSync(join(h.repo, 'scratch.txt'), 'untracked\n');
    const before = mainCheckout();

    h.settle(ws.id, 'DONE');
    h.shipper.checkBatch(batch.id);
    await h.jobs.idle();

    const shipped = getBatch(h.store.db, batch.id);
    expect(shipped.state).toBe('SHIPPED');
    expect(readFileSync(gateOut, 'utf8').trim()).toBe(wt);
    expect(onOrigin(h, batch.branch)).toBe(head);
    expect(h.gh.prCreates()).toMatchObject([
      { title: 'feat(app): add the alpha widget', head: batch.branch },
    ]);
    expect(shipped.worktreePath).toBeNull();
    expect(worktreePaths()).toEqual([realpathSync(h.repo)]);
    expect(existsSync(wt)).toBe(false);
    expect(getAppSetting(h.store.db, `checkout_pin.${batch.id}`)).toBeUndefined();
    expect(getAppSetting(h.store.db, `worktree_lockfile.${batch.id}`)).toBeUndefined();
    expect(h.git$('branch', '--list', batch.branch ?? '')).toContain(batch.branch ?? '');
    expect(mainCheckout()).toEqual(before);
    expect(h.cards()).toEqual([]);
  });

  it("runs a pull-request batch's gate under its own copy id and tears the copy down once when it ships, and gives none to a project with no Teardown Command", async () => {
    const gateSaw = join(h.dataDir, 'gate-copy-id');
    const tornDown = join(h.dataDir, 'teardowns');
    // Its commands act on the builder's stack, so nothing may call it a copy.
    const plain = await opened(h, { title: 'Beta' });
    expect(copyIdForBatch(h.store.db, plain.batch.id)).toBeNull();
    h.state.write((c) =>
      patchProject(c, h.project.id, {
        gateCommand: `printf '%s' "$TENDB_COPY_ID" > '${gateSaw}'`,
        copyTeardownCommand: `echo ran >> '${tornDown}'`,
      }),
    );
    const { batch, ws } = await opened(h);
    const copyId = copyIdForBatch(h.store.db, batch.id);
    if (copyId === null) throw new Error('a pull-request batch started with no copy id');
    expect(getCopyName(h.store.db, copyId)).toMatch(/-10db-alpha-/);
    // QA may start the copy's app in a local copy and in a pull-request one.
    h.state.write((c) => {
      patchProject(c, h.project.id, { appStartCommand: 'serve', copiesRunApp: true });
      insertLocalCopy(c, { batchId: plain.batch.id, teardownCommand: '' });
    });
    const qaCommand = (batchId: BatchDto['id']) =>
      qaAppCommandFor(h.store.db, {
        role: StepRole.Qa,
        projectId: h.project.id,
        batchId,
        runtimeHolds: false,
      });
    expect([qaCommand(batch.id), qaCommand(plain.batch.id)]).toEqual(['serve', 'serve']);
    await commitIn(h, batch, 'src/api/alpha.txt');
    h.settle(ws.id, 'DONE');
    h.shipper.checkBatch(batch.id);
    await h.jobs.idle();

    expect(getBatch(h.store.db, batch.id)).toMatchObject({ state: 'SHIPPED', worktreePath: null });
    expect(readFileSync(gateSaw, 'utf8')).toBe(copyId);
    expect(readFileSync(tornDown, 'utf8')).toBe('ran\n');
    expect(getPullRequestCopy(h.store.db, batch.id)?.retiredAt).not.toBeNull();
    expect(h.cards()).toEqual([]);
  });

  it.each(['held', 'lost'] as const)(
    "takes a pull-request task's after only in its own copy while its publisher is held (%s)",
    async (proof) => {
      const late: { pictures?: Pictures } = {};
      h.close();
      h = createDeliveryHarness(
        { workspaceMode: 'worktree' },
        {
          trigger: false,
          holdCopyCaptures: (batchId, signal) =>
            late.pictures?.holdCopy(batchId, signal) ?? Promise.resolve(() => undefined),
        },
      );
      const ran = join(h.dataDir, 'copy-app-and-teardown');
      h.state.write((c) =>
        patchProject(c, h.project.id, {
          appUrl: AppUrl.parse('http://127.0.0.1:8801'),
          areas: [{ name: 'api', globs: ['src/api/**'], role: AreaRole.Page, route: '/' }],
          // As a command copy setup saves is written: it serves on the port 10db names and stops unset.
          appStartCommand: `set -eu; echo "up $PORT" >> '${ran}'; echo "$TENDB_APP_URL"`,
          copiesRunApp: true,
          copyTeardownCommand: `echo down >> '${ran}'`,
        }),
      );
      const camera = new FakeCamera();
      const runtime = copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here')));
      let held = true;
      camera.onShoot = () => {
        held = proof === 'held';
      };
      const pictures = startPictures({
        appRuntime: {
          ...runtime,
          async hold(...args) {
            const result = await runtime.hold(...args);
            if (!result.ok) return result;
            return {
              ...result,
              lease: { ...result.lease, holdsPublisher: () => Promise.resolve(held) },
            };
          },
        },
        state: h.state,
        bus: h.bus,
        camera,
        daemonPort: Promise.resolve(8800),
        prepareBrowser: () => undefined,
        git: h.git,
        signIn: {
          gate: createGateRunner({ sandbox: null, logger: silentLogger }),
          dataDir: h.dataDir,
          now: () => Date.now(),
          sessionEnv: () => ({ PATH: '/usr/bin:/bin' }),
          rules: () => [],
          checkouts: () => [],
          answers: () => Promise.resolve(true),
          stacks: {
            containersOf: () => Promise.resolve({ containers: [], engineDown: false }),
            stackOnPort: () => Promise.resolve([]),
          },
          copyName: () => null,
          statusAt: () => Promise.resolve(200),
        },
        signInReporter: createSignInReporter({ state: h.state }),
        appPreviewHealth: (projectId) => readAppPreviewHealth(h.state.db, projectId),
        dataDir: h.dataDir,
        clock: new ManualClock(),
        logger: silentLogger,
        devUi: null,
        picturesNeed: () => null,
      });
      late.pictures = pictures;
      try {
        const { batch, ws } = await opened(h);
        await commitIn(h, batch, 'src/api/alpha.txt');
        const tip = h.gitAt(pathOf(batch), 'rev-parse', 'HEAD');
        h.settle(ws.id, 'DONE');
        h.shipper.checkBatch(batch.id);
        await h.jobs.idle();

        expect(hasTaskScreen(h.store.db, ws.taskId, ScreenKind.After)).toBe(proof === 'held');
        if (proof === 'held')
          expect(listPairedScreenRows(h.store.db, ws.taskId).at(-1)?.keptSha).toBe(tip);
        expect(camera.shots[0]?.held).toBeTypeOf('function');
        expect(getBatch(h.store.db, batch.id)).toMatchObject({
          state: 'SHIPPED',
          worktreePath: null,
        });
        const copyId = getPullRequestCopy(h.store.db, batch.id)?.copyId;
        if (copyId === undefined) throw new Error('the pull-request batch has no copy');
        const port = String(copyAppPort(copyId));
        expect(camera.shots.map((s) => s.appUrl)).toEqual([`http://127.0.0.1:${port}`]);
        expect(readFileSync(ran, 'utf8')).toBe(`up ${port}\ndown\n`);
        // The copy is gone: the shared app does not hold its work, so it is shot nowhere.
        const now = await pictures.shootNow({
          projectId: h.project.id,
          routes: ['/'],
          purpose: DesignCheckPurpose.LaneCheck,
          taskId: ws.taskId,
        });
        expect(now.shots).toEqual([]);
        expect(camera.shots).toHaveLength(1);
      } finally {
        await pictures.stop();
      }
    },
  );

  /**
   * A pull-request task whose after is refused because the container engine is under its floor, shipped as far
   * as the teardown that waits for its pictures: pictures, the copy app runtime and the Slack post wired as the
   * daemon wires them, over one clock and a memory reading the test sets.
   */
  async function shippedShortOfMemory() {
    const late: { pictures?: Pictures } = {};
    h.close();
    h = createDeliveryHarness(
      { workspaceMode: 'worktree' },
      {
        trigger: false,
        holdCopyCaptures: (batchId, signal) =>
          late.pictures?.holdCopy(batchId, signal) ?? Promise.resolve(() => undefined),
      },
    );
    const ran = join(h.dataDir, 'copy-app-and-teardown');
    h.state.write((c) =>
      patchProject(c, h.project.id, {
        appUrl: AppUrl.parse('http://127.0.0.1:8801'),
        areas: [{ name: 'api', globs: ['src/api/**'], role: AreaRole.Page, route: '/' }],
        appStartCommand: `set -eu; echo "up $PORT" >> '${ran}'; echo "$TENDB_APP_URL"`,
        copiesRunApp: true,
        copyTeardownCommand: `echo down >> '${ran}'`,
      }),
    );
    const clock = new ManualClock();
    const memory = { freeBytes: 1e9 };
    const slack = fakeSlack();
    const client = createSlackClient({
      fetch: slack.fetch,
      token: () => Promise.resolve('xoxb-test'),
      clock: new ManualClock(),
      timeoutMs: 5_000,
    });
    const post = createSlackPicturePost({
      state: h.ctx.state,
      inbox: h.ctx.inbox,
      logger: silentLogger,
      skipped: (taskId) => {
        const outlook = late.pictures?.outlook(taskId);
        return outlook?.kind === 'skipped' ? outlook.reason : null;
      },
      channelOf: () => ({ teamId: 'T1', channelId: 'C1', enabledAt: '2000-01-01T00:00:00.000Z' }),
      clientFor: () => client,
    });
    const camera = new FakeCamera();
    let afterCaptures = 0;
    const pictures = startPictures({
      appRuntime: copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here')), {
        clock,
        memory: () => ({
          pressure: 1,
          engineFreeBytes: memory.freeBytes,
          engineTotalBytes: 8e9,
          floorBytes: 2e9,
        }),
      }),
      state: h.state,
      bus: h.bus,
      camera,
      daemonPort: Promise.resolve(8800),
      prepareBrowser: () => undefined,
      git: h.git,
      signIn: {
        gate: createGateRunner({ sandbox: null, logger: silentLogger }),
        dataDir: h.dataDir,
        now: () => Date.now(),
        sessionEnv: () => ({ PATH: '/usr/bin:/bin' }),
        rules: () => [],
        checkouts: () => [],
        answers: () => Promise.resolve(true),
        stacks: {
          containersOf: () => Promise.resolve({ containers: [], engineDown: false }),
          stackOnPort: () => Promise.resolve([]),
        },
        copyName: () => null,
        statusAt: () => Promise.resolve(200),
      },
      signInReporter: createSignInReporter({ state: h.state }),
      appPreviewHealth: (projectId) => readAppPreviewHealth(h.state.db, projectId),
      dataDir: h.dataDir,
      clock,
      logger: silentLogger,
      devUi: null,
      picturesNeed: () => null,
      onAfterCapture: (taskId) => {
        afterCaptures += 1;
        post.announceTask(taskId);
      },
    });
    late.pictures = pictures;
    const { batch, ws } = await opened(h);
    // The page as it was, so the after has a comparison to post.
    const viewport = h.project.screens.viewports[0];
    const theme = h.project.screens.themes[0];
    if (viewport === undefined || theme === undefined) throw new Error('the project has no screen');
    const bytes = noisePng(64, 64);
    const file = writePicture(h.dataDir, bytes);
    h.state.write((c) =>
      insertTaskScreen(c, {
        taskId: ws.taskId,
        turnId: null,
        kind: ScreenKind.Before,
        route: '/',
        viewport,
        theme,
        sha256: file.sha256,
        size: bytes.length,
        width: 64,
        height: 64,
        storedPath: file.storedPath,
        keptSha: null,
        settled: true,
        pageTime: '2000-01-01T00:00:00.000Z',
      }),
    );
    await commitIn(h, batch, 'src/api/alpha.txt');
    h.settle(ws.id, 'DONE');
    h.shipper.checkBatch(batch.id);
    await waitFor(() => afterCaptures > 0);
    const copyId = getPullRequestCopy(h.store.db, batch.id)?.copyId;
    if (copyId === undefined) throw new Error('the pull-request batch has no copy');
    return {
      batchId: batch.id,
      taskId: ws.taskId,
      runId: ws.id,
      pictures,
      post,
      camera,
      clock,
      memory,
      slack,
      port: String(copyAppPort(copyId)),
      ran: () => (existsSync(ran) ? readFileSync(ran, 'utf8') : ''),
    };
  }

  /** Moves the clock on by one reading of the app meter, and lets what that woke run. */
  async function nextReading(clock: ManualClock): Promise<void> {
    clock.advance(30_000);
    await new Promise((resolve) => setImmediate(resolve));
  }

  it("takes a pull-request task's after once when its copy's memory frees up, holding the teardown for it", async () => {
    const held = await shippedShortOfMemory();
    try {
      expect(held.pictures.outlook(held.taskId)).toEqual({
        kind: 'wait',
        cause: 'awaiting_room',
      });
      expect([held.camera.shots.length, held.slack.posts.length, held.ran()]).toEqual([0, 0, '']);

      held.memory.freeBytes = 4e9;
      await nextReading(held.clock);
      await waitFor(() => held.slack.uploads.length > 0);
      await h.jobs.idle();
      await nextReading(held.clock);

      expect(held.camera.shots.map((s) => s.appUrl)).toEqual([`http://127.0.0.1:${held.port}`]);
      expect(held.slack.uploads).toHaveLength(1);
      expect(held.slack.posts).toEqual([]);
      expect(held.ran()).toBe(`up ${held.port}\ndown\n`);
    } finally {
      await held.pictures.stop();
    }
  });

  it("says once that memory was too short when a pull-request copy's memory never frees up, then tears the copy down", async () => {
    const held = await shippedShortOfMemory();
    try {
      for (let reading = 0; reading < 7; reading += 1) await nextReading(held.clock);
      await h.jobs.idle();
      await waitFor(() => held.slack.posts.length > 0);

      expect(held.pictures.outlook(held.taskId)).toMatchObject({
        kind: 'skipped',
        cause: 'memory_refused',
      });
      expect(held.ran()).toBe('down\n');

      held.memory.freeBytes = 4e9;
      await nextReading(held.clock);
      held.post.announceTask(held.taskId);
      await new Promise((resolve) => setImmediate(resolve));

      expect(held.camera.shots).toEqual([]);
      expect(held.slack.uploads).toEqual([]);
      expect(held.slack.posts).toHaveLength(1);
      expect(held.slack.posts[0]?.text).toContain(
        "No before and after pictures: memory was too short to start the separate copy's own app.",
      );
      expect(held.slack.posts[0]?.text).not.toContain('no app to shoot');

      // A later attempt that fails another way, even in the same words, is not a memory refusal.
      const shoot = held.camera.shoot.bind(held.camera);
      held.camera.shoot = async (input) => ({
        ...(await shoot(input)),
        outcome: 'failed',
        png: null,
        reason: "memory was too short to start the separate copy's own app",
      });
      h.bus.publish([
        {
          seq: Number.MAX_SAFE_INTEGER,
          type: EventType.WorkstreamChanged,
          entityType: 'workstream',
          entityId: held.runId,
          data: { from: 'RUNNING', to: 'DONE' },
          at: h.state.now(),
        },
      ]);
      await waitFor(() => {
        const outlook = held.pictures.outlook(held.taskId);
        return outlook.kind === 'skipped' && outlook.cause === 'capture_failed';
      });
    } finally {
      await held.pictures.stop();
    }
  });

  it('ends a wait for room when the pull-request copy is retired under it: one memory post, no shot, and the teardown goes on', async () => {
    const held = await shippedShortOfMemory();
    try {
      // A retire whose own wait was cut short, as Remove anyway does.
      const release = await held.pictures.holdCopy(held.batchId, AbortSignal.abort());
      release();
      await waitFor(() => held.ran() === 'down\n' && held.slack.posts.length > 0);

      held.memory.freeBytes = 4e9;
      for (let reading = 0; reading < 7; reading += 1) await nextReading(held.clock);
      held.post.announceTask(held.taskId);
      await new Promise((resolve) => setImmediate(resolve));

      expect(held.pictures.outlook(held.taskId)).toMatchObject({
        kind: 'skipped',
        cause: 'memory_refused',
      });
      expect(held.camera.shots).toEqual([]);
      expect(held.slack.uploads).toEqual([]);
      expect(held.slack.posts.map((p) => p.text)).toEqual([
        expect.stringContaining("memory was too short to start the separate copy's own app"),
      ]);
      expect(held.ran()).toBe('down\n');
    } finally {
      await held.pictures.stop();
    }
  });

  it('drops a wait for room without a word when pictures stop, and nothing shoots or posts once memory frees', async () => {
    const held = await shippedShortOfMemory();
    await held.pictures.stop();
    await waitFor(() => held.ran() === 'down\n');

    held.memory.freeBytes = 4e9;
    for (let reading = 0; reading < 7; reading += 1) await nextReading(held.clock);

    expect(held.camera.shots).toEqual([]);
    expect(held.slack.uploads).toEqual([]);
    expect(held.slack.posts).toEqual([]);
    expect(held.ran()).toBe('down\n');
  });

  it('removes a pull-request copy whose pinned teardown keeps failing when the builder answers Remove anyway, freeing its branch', async () => {
    h.state.write((c) => patchProject(c, h.project.id, { copyTeardownCommand: 'false' }));
    const { batch, ws } = await opened(h);
    const wt = pathOf(batch);
    await commitIn(h, batch, 'src/api/alpha.txt');
    h.settle(ws.id, 'DONE');
    h.shipper.checkBatch(batch.id);
    await h.jobs.idle();
    const card = h.only(h.cards());
    expect(card.options.map((o) => o.label)).toEqual(['Retry', 'Remove anyway']);
    expect(existsSync(wt)).toBe(true);
    const inbox = createInboxService({
      state: h.state,
      onParkedAnswer: () => undefined,
      onFlagAnswer: createWorktreeCardAnswers(h.ctx, {
        starter: h.starter,
        abandon: (id) => h.shipper.abandon(id),
      }),
    });

    inbox.answer(card.id, { choice: 'Remove anyway' });
    await h.jobs.idle();

    expect(getBatch(h.store.db, batch.id).worktreePath).toBeNull();
    expect(worktreePaths()).toEqual([realpathSync(h.repo)]);
    expect(getPullRequestCopy(h.store.db, batch.id)?.retiredAt).not.toBeNull();
    expect(h.cards()).toEqual([]);
  });

  it('runs one teardown of a copy at a time, and none for a caller stopped while it waited', async () => {
    h.state.write((c) => patchProject(c, h.project.id, { copyTeardownCommand: 'true' }));
    const { batch } = await opened(h);
    h.state.write((c) => {
      transitionBatch(c, batch.id, { to: 'SHIPPING' });
      transitionBatch(c, batch.id, { to: 'CLOSED' });
    });
    const run = h.ctx.copyTeardown.run.bind(h.ctx.copyTeardown);
    const entered = Promise.withResolvers<undefined>();
    const gate = Promise.withResolvers<undefined>();
    const spy = vi.spyOn(h.ctx.copyTeardown, 'run').mockImplementation(async (input) => {
      entered.resolve(undefined);
      await gate.promise;
      return run(input);
    });
    const first = retireCopy(h.ctx, batch.id, new AbortController().signal);
    await entered.promise;
    const stop = new AbortController();
    const second = retireCopy(h.ctx, batch.id, stop.signal);
    stop.abort();
    gate.resolve(undefined);

    expect(await Promise.all([first, second])).toEqual(['retired', 'failed']);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(h.cards()).toEqual([]);
  });

  it("closes a worktree batch with no commits, removes the worktree, deletes its branch at the base and drops its tasks' kept starts", async () => {
    const { batch, ws } = await opened(h);
    h.git$('update-ref', `refs/10db/${basename(h.worktreeRoot)}/starts/${ws.id}`, 'HEAD');
    h.settle(ws.id, 'DONE');
    h.shipper.checkBatch(batch.id);
    await h.jobs.idle();
    const closed = getBatch(h.store.db, batch.id);
    expect(closed.state).toBe('CLOSED');
    expect(closed.worktreePath).toBeNull();
    expect(worktreePaths()).toEqual([realpathSync(h.repo)]);
    expect(h.git$('branch', '--list', batch.branch ?? '')).toBe('');
    expect(h.gh.prCreates()).toEqual([]);
    expect(h.git$('for-each-ref', '--format=%(refname)', 'refs/10db/')).toBe('');
  });

  it("removes the compose projects its lanes started when a batch is retired, and no other project's", async () => {
    const { batch, ws } = await opened(h);
    const socket = '/var/run/docker.sock';
    const here = pathOf(batch);
    const world = {
      containers: [
        { id: 'mine', project: 'amp144-6suq9b', dir: join(here, 'e2e') },
        { id: 'main', project: 'app', dir: h.repo },
        { id: 'open-task', project: 'amps-board-pack-qa', dir: '/elsewhere/other-task' },
      ],
      volumes: ['amp144-6suq9b_data', 'app_data', 'amps-board-pack-qa_data'],
    };
    const listed = (project: string) =>
      world.containers
        .filter((c) => c.project === project)
        .map((c) => ({
          id: c.id,
          names: [c.id],
          image: 'img',
          binds: [],
          composeDir: c.dir,
          composeProject: c.project,
          socket,
        }));
    const composeEngine = {
      containersOf: (_socket: string, project: string) => Promise.resolve(listed(project)),
      removeContainer: (c: { id: string }) => {
        world.containers = world.containers.filter((x) => x.id !== c.id);
        return Promise.resolve();
      },
      networksOf: () => Promise.resolve([]),
      removeNetwork: () => Promise.resolve(),
      volumesOf: (_socket: string, project: string) =>
        Promise.resolve(world.volumes.filter((v) => v.startsWith(`${project}_`))),
      removeVolume: (_socket: string, name: string) => {
        world.volumes = world.volumes.filter((v) => v !== name);
        return Promise.resolve();
      },
    };
    h.state.write((w) => {
      recordStacks(w, ws.id, [{ project: 'amp144-6suq9b', workingDir: join(here, 'e2e'), socket }]);
      transitionBatch(w, batch.id, { to: 'SHIPPING' });
      transitionBatch(w, batch.id, { to: 'CLOSED' });
    });
    await retireWorktree({ ...h.ctx, composeEngine }, batch.id);
    expect(world.containers.map((c) => c.id)).toEqual(['main', 'open-task']);
    expect(world.volumes).toEqual(['app_data', 'amps-board-pack-qa_data']);
    expect(recordedStacks(h.store.db, ws.id)).toEqual([]);
  });

  // Value: protects=a copy whose landing check failed or timed out has its containers stopped, and up
  // again when Retry's check runs; fails_when=the stack stays up until Abandon, or Retry's check runs
  // with it stopped; why_new=core area recovery and containers, from an escaped bug (a failed copy's
  // stack ran for 30 hours); no_claim=a real engine, or how long health checks take.
  it('stops a failed copy’s containers after a failed or timed-out check, and has them up again when Retry’s check runs', async () => {
    let copy = '';
    let running = false;
    /** Whether the container was up as each gate run began. */
    const upAtGate: boolean[] = [];
    let verdict: Partial<GateResult> = { exitCode: 1 };
    h.close();
    h = createDeliveryHarness(
      { workspaceMode: 'worktree' },
      {
        trigger: false,
        maxFixAttempts: 0,
        shipGate: (inner) => ({
          async run(request) {
            upAtGate.push(running);
            // The check's `compose up`, which outlives it.
            running = true;
            return { ...(await inner.run(request)), ...verdict };
          },
        }),
        copyContainers: {
          list: () => {
            const container = {
              id: 'web',
              names: ['/web'],
              image: 'app',
              binds: [],
              composeDir: copy,
              composeProject: 'app',
              socket: '/var/run/docker.sock',
            };
            return Promise.resolve({ containers: running ? [container] : [], failed: [] });
          },
          stop: () => {
            running = false;
            return Promise.resolve();
          },
          start: () => {
            running = true;
            return Promise.resolve('started');
          },
          starting: () => Promise.resolve(false),
        },
      },
    );
    h.state.write((c) => patchProject(c, h.project.id, { sandboxDocker: true }));
    const { batch, ws } = await opened(h);
    copy = pathOf(batch);
    await commitIn(h, batch, 'src/api/alpha.txt');
    h.settle(ws.id, 'DONE');
    h.shipper.checkBatch(batch.id);
    await h.jobs.idle();
    expect(getBatch(h.store.db, batch.id).state).toBe('FAILED');
    expect(running).toBe(false);

    for (const [next, state] of [
      [{ timedOut: true }, 'FAILED'],
      [{}, 'SHIPPED'],
    ] as const) {
      verdict = next;
      const earlier = upAtGate.length;
      h.shipper.ship(batch.id);
      await h.jobs.idle();
      expect(upAtGate[earlier]).toBe(true);
      expect(getBatch(h.store.db, batch.id).state).toBe(state);
      if (state === 'FAILED') expect(running).toBe(false);
    }
  });

  it("keeps a CLOSED batch's branch that moved", async () => {
    const { batch } = await opened(h);
    const moved = await commitIn(h, batch, 'src/api/late.txt');
    h.state.write((c) => {
      transitionBatch(c, batch.id, { to: 'SHIPPING' });
      transitionBatch(c, batch.id, { to: 'CLOSED' });
    });
    await retireWorktree(h.ctx, batch.id);
    expect(getBatch(h.store.db, batch.id).worktreePath).toBeNull();
    expect(worktreePaths()).toEqual([realpathSync(h.repo)]);
    expect(h.git$('rev-parse', `refs/heads/${batch.branch ?? ''}`)).toBe(moved);
    // Safe to repeat once cleared.
    await retireWorktree(h.ctx, batch.id);
    expect(h.git$('rev-parse', `refs/heads/${batch.branch ?? ''}`)).toBe(moved);
  });

  // Value: protects=a batch's own copy holding files its runs left uncommitted ships what they
  // committed, the files copied and checked first; fails_when=the batch stops FAILED on dirty_checkout
  // with no way on, or the files are shipped or lost; why_new=escaped bug (a stray uncommitted file in
  // a copy stopped its ship with only a card); no_claim=what the builder does with the copy.
  it("sets aside the worktree's uncommitted files under the kept folder and ships what its runs committed", async () => {
    const { batch, ws } = await opened(h);
    const wt = pathOf(batch);
    await commitIn(h, batch, 'src/api/alpha.txt');
    writeFileSync(join(wt, 'src', 'api', 'stray.txt'), 'not committed\n');
    h.settle(ws.id, 'DONE');
    h.shipper.checkBatch(batch.id);
    await h.jobs.idle();
    expect(getBatch(h.store.db, batch.id).state).toBe('SHIPPED');
    const shipped = onOrigin(h, batch.branch) ?? 'none';
    expect(h.git$('ls-tree', '-r', '--name-only', shipped).split('\n')).toContain(
      'src/api/alpha.txt',
    );
    expect(h.git$('ls-tree', '-r', '--name-only', shipped)).not.toContain('stray.txt');
    const copies = readdirSync(h.keptRoot, { recursive: true, encoding: 'utf8' }).filter(
      (p) => basename(p) === 'stray.txt',
    );
    expect(copies.map((p) => readFileSync(join(h.keptRoot, p), 'utf8'))).toEqual([
      'not committed\n',
    ]);
    const notice = h.notices().find((n) => n.key === `copy-set-aside:${batch.id}`);
    expect(notice?.body).toContain('src/api/stray.txt');
  });

  it("does not ship a batch whose only run was cancelled: its edits stay in the worktree, the tasks' notice says where, and starting the task again goes on from them", async () => {
    const { batch, ws } = await opened(h);
    const wt = pathOf(batch);
    const stray = join(wt, 'src', 'api', 'half-done.txt');
    mkdirSync(dirname(stray), { recursive: true });
    writeFileSync(stray, 'edited when the run was cancelled\n');

    h.settle(ws.id, 'CANCELLED');
    h.shipper.checkBatch(batch.id);
    await h.jobs.idle();

    expect(getBatch(h.store.db, batch.id)).toMatchObject({ state: 'OPEN', worktreePath: wt });
    expect(h.cards()).toEqual([]);
    expect(existsSync(stray)).toBe(true);
    const notice = getBatch(h.store.db, batch.id).notices.find((n) => n.key === 'cancelled-kept');
    expect(notice?.body).toContain(wt);
    expect(notice?.body).toContain('src/api/half-done.txt');
    expect(notice?.body).toContain('Starting the task again goes on from them');

    // A restart that can't join adds no run, so the batch says again that it keeps the work: the
    // next start still joins it, and the cleanup sweep still finds it.
    gitIn(wt, 'switch', '-q', '-c', 'elsewhere');
    h.starter.startTask(ws.taskId);
    await h.jobs.idle();
    expect(h.cards().map((card) => card.title)).toEqual([
      "Task not started: the project's folder is on another branch",
    ]);
    expect(getBatch(h.store.db, batch.id).notices).toEqual([notice]);
    gitIn(wt, 'switch', '-q', branchOf(batch));

    // Starting the task again joins the batch, so the new run finds the edits where they were.
    h.starter.startTask(ws.taskId);
    await h.jobs.idle();
    const runs = listWorkstreams(h.store.db, { batchId: batch.id });
    expect(runs.map((run) => run.taskId)).toEqual([ws.taskId, ws.taskId]);
    expect(listWorkstreams(h.store.db, {})).toHaveLength(2);
    expect(getBatch(h.store.db, batch.id)).toMatchObject({ state: 'OPEN', worktreePath: wt });
    expect(getBatch(h.store.db, batch.id).notices.map((n) => n.key)).not.toContain(
      'cancelled-kept',
    );
    expect(existsSync(stray)).toBe(true);
  });

  it('closes a batch whose only run was cancelled when it left nothing behind', async () => {
    const { batch, ws } = await opened(h);
    h.settle(ws.id, 'CANCELLED');
    h.shipper.checkBatch(batch.id);
    await h.jobs.idle();
    expect(getBatch(h.store.db, batch.id)).toMatchObject({ state: 'CLOSED', worktreePath: null });
    expect(h.cards()).toEqual([]);
    expect(h.gh.prCreates()).toEqual([]);
  });
});

describe("the base, brought into a worktree batch's branch before the shipping gate", () => {
  /** Ships one finished task's batch and waits for the ship to settle. */
  async function ship(batch: BatchDto, ws: WorkstreamDto): Promise<BatchDto> {
    h.settle(ws.id, 'DONE');
    h.shipper.checkBatch(batch.id);
    await h.jobs.idle();
    return getBatch(h.store.db, batch.id);
  }

  it("gates and pushes the branch merged with main as origin has it now, and reads the PR's base from it", async () => {
    const { batch, ws } = await opened(h);
    const head = await commitIn(h, batch, 'src/api/alpha.txt');
    const teammate = h.teammatePush('main', 'src/ui/teammate.txt');
    // Passes only where main's newer commit is in the worktree.
    gate('test -f src/ui/teammate.txt');

    const shipped = await ship(batch, ws);

    expect(shipped.state).toBe('SHIPPED');
    expect(shipped.baseSha).toBe(teammate);
    const tip = onOrigin(h, batch.branch) ?? '';
    expect(h.origin$('log', '-1', '--format=%P', tip)).toBe(`${head} ${teammate}`);
    expect(h.origin$('ls-tree', '-r', '--name-only', tip).split('\n')).toEqual(
      expect.arrayContaining(['src/api/alpha.txt', 'src/ui/teammate.txt']),
    );
    expect(h.gh.prCreates()).toHaveLength(1);
    expect(h.cards()).toEqual([]);
  });

  it("ships the branch as it is when it conflicts with main, with no card; the tasks say the pull request conflicts once the worktree's own notice goes", async () => {
    const { batch, ws } = await opened(h);
    // Both sides add a binary file: git can't lay the choice out as markers, so it stays the builder's.
    const head = await commitIn(h, batch, 'src/api/both.bin', 'ours\0\n');
    h.teammatePush('main', 'src/api/both.bin', 'theirs\0\n');

    const shipped = await ship(batch, ws);

    expect(shipped.state).toBe('SHIPPED');
    expect(onOrigin(h, batch.branch)).toBe(head);
    // The shipping gate meets the conflict and raises nothing: the pull request shows it now.
    expect(listInbox(h.store.db, {})).toEqual([]);
    const [notice, ...rest] = getBatch(h.store.db, batch.id).notices;
    expect(rest).toEqual([]);
    expect(notice).toMatchObject({
      key: 'base-conflict',
      tone: 'warning',
      line: 'Pull request conflicts with main',
    });
    expect(notice?.body).toContain('Update branch');
    expect(notice?.body).not.toContain(batch.worktreePath ?? 'no worktree');
  });

  it("clears the batch's base notices, and closes the cards an earlier build raised, when its worktree goes", async () => {
    const { batch, ws } = await opened(h);
    const path = pathOf(batch);
    h.state.write((w) => {
      setBatchNotice(w, batch.id, baseNotices.conflict(batch, path, ['README.md']));
      setBatchNotice(w, batch.id, baseNotices.kept(batch, path, ['build/']));
    });
    raise(h.inbox, h.project.id, {
      tier: 'ask',
      urgency: 'high',
      closesWhen: { by: 'answer' },
      decision: decidedByBuilder(BuilderOwns.OutOfMoves),
      title: 'Batch conflicts with main',
      body: 'x',
      foldKey: baseConflictKey(batch.id),
    });
    expect(getBatch(h.store.db, batch.id).notices).toHaveLength(2);
    expect(h.cards()).toHaveLength(1);
    h.settle(ws.id, 'DONE');
    h.shipper.checkBatch(batch.id);
    await h.jobs.idle();
    expect(getBatch(h.store.db, batch.id)).toMatchObject({
      state: 'CLOSED',
      worktreePath: null,
      notices: [],
    });
    expect(h.cards()).toEqual([]);
  });

  it('names what kept main out in the fix task of a shipping gate that failed', async () => {
    const { batch, ws } = await opened(h);
    await commitIn(h, batch, 'src/api/both.bin', 'ours\0\n');
    h.teammatePush('main', 'src/api/both.bin', 'theirs\0\n');
    gate('false');

    const failed = await ship(batch, ws);

    expect(failed.state).toBe('OPEN');
    const fix = h.only(
      listTasks(h.store.db, h.project.id).filter((t) => t.title.startsWith('Fix the gate')),
    );
    expect(fix.description).toMatch(
      /^origin\/main conflicts with this branch in src\/api\/both\.bin/,
    );
    expect(onOrigin(h, batch.branch)).toBeNull();
  });

  describe('a conflict whose markers a session can resolve, met at the shipping gate', () => {
    /** Both sides changed the one line of README.md. */
    async function overlapping() {
      const { batch, ws } = await opened(h);
      const own = await commitIn(h, batch, 'README.md', '# ours\n');
      const teammate = h.teammatePush('main', 'README.md', '# theirs\n');
      return { batch, ws, own, teammate };
    }

    /** The workstream the shipper queued for the batch's last task, beside the one that was Done. */
    function queuedBeside(batch: BatchDto, ws: WorkstreamDto): WorkstreamDto {
      const all = listWorkstreams(h.store.db, { batchId: batch.id });
      expect(all).toHaveLength(2);
      const next = all.find((w) => w.id !== ws.id);
      if (!next) throw new Error('no second workstream');
      return next;
    }

    it('reopens the batch with its last task queued to merge, runs no gate on the branch, pushes nothing and raises no card, then ships the resolved branch with the gate run on the merge', async () => {
      const { batch, ws, own, teammate } = await overlapping();

      const reopened = await ship(batch, ws);

      expect(reopened).toMatchObject({ state: 'OPEN', failure: null });
      expect(existsSync(gateOut)).toBe(false);
      expect(onOrigin(h, batch.branch)).toBeNull();
      expect(h.cards()).toEqual([]);
      expect(gitIn(pathOf(batch), 'log', '-1', '--format=%P')).toBe(`${own} ${teammate}`);
      expect(readFileSync(join(pathOf(batch), 'README.md'), 'utf8')).toContain('<<<<<<< ');
      const next = queuedBeside(batch, ws);
      expect(next).toMatchObject({
        taskId: ws.taskId,
        batchId: batch.id,
        state: 'QUEUED',
        nextAction: { kind: 'merge', base: 'origin/main', paths: ['README.md'] },
      });
      expect(next.steps.map((s) => [s.role, s.status])).toEqual([['implement', 'running']]);
      expect(getWorkstream(h.store.db, ws.id).state).toBe('DONE');
      expect(getTask(h.store.db, ws.taskId).status).toBe('open');
      expect(h.only(reopened.notices)).toMatchObject({ key: 'base-conflict', tone: 'info' });

      // The session resolves the markers and its task is done: the merge ships.
      await commitIn(h, batch, 'README.md', '# ours and theirs\n');
      // The worktree goes once the batch ships.
      const worktree = realpathSync(pathOf(batch));
      h.settle(next.id, 'DONE');
      h.shipper.checkBatch(batch.id);
      await h.jobs.idle();

      expect(getBatch(h.store.db, batch.id).state).toBe('SHIPPED');
      expect(readFileSync(gateOut, 'utf8').trim()).toBe(worktree);
      const tip = onOrigin(h, batch.branch) ?? '';
      expect(h.origin$('show', `${tip}:README.md`)).toBe('# ours and theirs');
      expect(h.cards()).toEqual([]);
    });

    it('does the same for markers an earlier gate left, without merging again, and never runs a gate on them', async () => {
      const { batch, ws } = await overlapping();
      await createBaseUpdates(h.ctx).beforeGate(batch.id, new AbortController().signal, {
        inSession: true,
      });
      const merged = gitIn(pathOf(batch), 'rev-parse', 'HEAD');

      const reopened = await ship(batch, ws);

      expect(reopened.state).toBe('OPEN');
      expect(gitIn(pathOf(batch), 'rev-parse', 'HEAD')).toBe(merged);
      expect(existsSync(gateOut)).toBe(false);
      expect(h.cards()).toEqual([]);
      expect(queuedBeside(batch, ws).nextAction).toMatchObject({
        kind: 'merge',
        paths: ['README.md'],
      });
    });

    it('raises one card naming the files and why when the last task cannot take the merge', async () => {
      const { batch, ws } = await overlapping();
      h.settle(ws.id, 'DONE');
      h.state.write((c) => {
        setTaskStatus(c, ws.taskId, 'cancelled');
      });
      h.shipper.checkBatch(batch.id);
      await h.jobs.idle();

      expect(getBatch(h.store.db, batch.id)).toMatchObject({
        state: 'FAILED',
        failure: 'base_conflict',
      });
      expect(existsSync(gateOut)).toBe(false);
      expect(listWorkstreams(h.store.db, { batchId: batch.id })).toHaveLength(1);
      const card = h.only(h.cards());
      expect(card.title).toContain('conflicts with the branch it merges into');
      expect(card.body).toContain('README.md');
      expect(card.body).toContain('was closed');
    });
  });

  it('merges nothing for a project with no gate: the builder checked the work as it is', async () => {
    h.state.write((c) => patchProject(c, h.project.id, { gateCommand: null }));
    const { batch, ws } = await opened(h);
    const head = await commitIn(h, batch, 'src/api/alpha.txt');
    h.teammatePush('main', 'src/ui/teammate.txt');

    const shipped = await ship(batch, ws);

    expect(shipped.state).toBe('SHIPPED');
    expect(onOrigin(h, batch.branch)).toBe(head);
  });
});

describe('Retry of a FAILED worktree batch', () => {
  beforeEach(() => {
    // An ignored node_modules the seed copies into every new worktree.
    h.commit('.gitignore', 'node_modules/\n');
    h.git$('push', '-q', 'origin', 'main');
    mkdirSync(join(h.repo, 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(join(h.repo, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;\n');
  });

  const retries: {
    name: string;
    /** What the builder or a crash did to the worktree; returns the gate's extra check. */
    before: (wt: string, gitDir: string) => string;
    shipped: boolean;
  }[] = [
    {
      name: 'keeps a whole worktree',
      before: (_wt, gitDir) => {
        writeFileSync(join(gitDir, '10db-test-kept'), '');
        return `test -f '${join(gitDir, '10db-test-kept')}'`;
      },
      shipped: true,
    },
    {
      name: 'rebuilds a missing worktree from the branch',
      before: (wt) => {
        rmSync(wt, { recursive: true, force: true });
        return 'test -f node_modules/pkg/index.js';
      },
      shipped: true,
    },
    {
      name: 'rebuilds a half-made worktree',
      before: (_wt, gitDir) => {
        rmSync(join(gitDir, 'index'));
        return 'test -f src/api/alpha.txt';
      },
      shipped: true,
    },
    {
      name: 'rebuilds a clean worktree on another branch',
      before: (wt) => {
        gitIn(wt, 'switch', '-q', '-c', 'other-clean');
        return 'test -f src/api/alpha.txt';
      },
      shipped: true,
    },
    {
      name: 'refuses a worktree on another branch with changes',
      before: (wt) => {
        gitIn(wt, 'switch', '-q', '-c', 'other-dirty');
        writeFileSync(join(wt, 'README.md'), '# the builder was here\n');
        return 'true';
      },
      shipped: false,
    },
  ];

  it(
    'ships a FAILED batch on Retry from a whole or rebuilt worktree, and refuses one on another branch with changes',
    async () => {
      // One batch per case, one after another; the refused one last, as it keeps its worktree.
      for (const [i, { name, before, shipped }] of retries.entries()) {
        const { batch, head } = await failedAfterWork(`case ${String(i)}\n`);
        const wt = pathOf(batch);
        gate(before(wt, gitIn(wt, 'rev-parse', '--absolute-git-dir')));
        const prs = h.gh.prCreates().length;

        h.shipper.ship(batch.id);
        await h.jobs.idle();

        const now = getBatch(h.store.db, batch.id);
        if (shipped) {
          expect.soft(now.state, name).toBe('SHIPPED');
          expect.soft(readFileSync(gateOut, 'utf8').trim(), name).toBe(wt);
          expect.soft(onOrigin(h, batch.branch), name).toBe(head);
          expect.soft(h.gh.prCreates(), name).toHaveLength(prs + 1);
          expect.soft(now.worktreePath, name).toBeNull();
          expect.soft(worktreePaths(), name).toEqual([realpathSync(h.repo)]);
          continue;
        }
        expect
          .soft(now, name)
          .toMatchObject({ state: 'FAILED', failure: 'wrong_branch', worktreePath: wt });
        expect.soft(h.only(h.cards()).body, name).toContain(wt);
        expect
          .soft(readFileSync(join(wt, 'README.md'), 'utf8'), name)
          .toBe('# the builder was here\n');
        expect.soft(gitIn(wt, 'branch', '--show-current'), name).toBe('other-dirty');
        expect.soft(onOrigin(h, batch.branch), name).toBeNull();
        expect.soft(h.gh.prCreates(), name).toHaveLength(prs);
      }
    },
    LOOP_TIMEOUT,
  );

  it('refuses a directory git does not list at the worktree path, naming it, and leaves it', async () => {
    const { batch } = await failedAfterWork();
    const wt = pathOf(batch);
    h.git$('worktree', 'remove', '--force', '--force', wt);
    mkdirSync(wt);
    writeFileSync(join(wt, 'mine.txt'), 'the builder put this here\n');

    h.shipper.ship(batch.id);
    await h.jobs.idle();

    expect(getBatch(h.store.db, batch.id)).toMatchObject({ state: 'FAILED', worktreePath: wt });
    const card = h.only(h.cards());
    expect(card.title).toContain('a folder is in the way');
    expect(card.body).toContain(wt);
    expect(card.body).toContain('git lists no worktree there');
    expect(card.body).toContain('press Try Again');
    expect(readFileSync(join(wt, 'mine.txt'), 'utf8')).toBe('the builder put this here\n');
    expect(h.gh.prCreates()).toEqual([]);
  });

  it('makes one worktree whole once when two repairs of the batch run at once', async () => {
    const { batch } = await failedAfterWork();
    const wt = pathOf(batch);
    rmSync(wt, { recursive: true, force: true });
    const signal = new AbortController().signal;
    const outcomes = await Promise.all([
      ensureWorktreeWhole(h.ctx, batch, signal),
      ensureWorktreeWhole(h.ctx, batch, signal),
    ]);
    expect(outcomes.sort()).toEqual(['replaced', 'whole']);
    expect(gitIn(wt, 'branch', '--show-current')).toBe(batch.branch);
    expect(worktreePaths()).toEqual([realpathSync(h.repo), wt]);
  });

  it('refuses a replaced worktree whose dependency install fails, removing it and naming the cause, and asks about a host the sandbox blocked the install from', async () => {
    h.commit('pnpm-lock.yaml', 'lockfileVersion: 9\n');
    h.git$('push', '-q', 'origin', 'main');
    // The seed needs a node_modules to refresh.
    writeFileSync(join(h.repo, '.gitignore'), 'node_modules/\n');
    mkdirSync(join(h.repo, 'node_modules'), { recursive: true });

    // An install the sandbox blocked from a host.
    const blocked = (await failedAfterWork('blocked\n')).batch;
    rmSync(pathOf(blocked), { recursive: true, force: true });
    h.pnpm.blockedFrom('registry.npmjs.org');

    expect(await ensureWorktreeWhole(h.ctx, blocked, new AbortController().signal)).toBe('refused');
    const host = h.only(h.cards().filter((c) => c.title === 'Let tasks reach registry.npmjs.org?'));
    expect(JSON.stringify(host.detail?.['brief'])).toContain(`Ran install (${INSTALL_SUMMARY})`);
    expect(host.targets).toEqual([]);
    const refused = h.only(
      h.cards().filter((c) => c.title.includes('installing its packages failed')),
    );
    expect(refused.body).toContain('The install was blocked from reaching registry.npmjs.org');
    expect(refused.body).not.toMatch(/the gate was blocked|run the gate again/i);

    // An install that fails on its own, in another batch.
    h.pnpm.succeed();
    const earlier = new Set(h.cards().map((c) => c.id));
    const { batch } = await failedAfterWork('failed\n');
    const wt = pathOf(batch);
    rmSync(wt, { recursive: true, force: true });
    h.pnpm.failWith(1, 'ERR_PNPM_META_FETCH_FAIL');

    const outcome = await ensureWorktreeWhole(h.ctx, batch, new AbortController().signal);

    expect(outcome).toBe('refused');
    expect(h.only(h.cards().filter((c) => !earlier.has(c.id))).body).toContain(
      'ERR_PNPM_META_FETCH_FAIL',
    );
    expect(existsSync(wt)).toBe(false);
    expect(existsSync(pathOf(blocked))).toBe(false);
    expect(worktreePaths()).toEqual([realpathSync(h.repo)]);
  });

  it('refuses, and removes nothing, when git no longer trusts the worktree', async () => {
    const { batch } = await failedAfterWork();
    const wt = pathOf(batch);
    gitIn(wt, 'switch', '-q', '-c', 'other');
    writeFileSync(join(wt, 'README.md'), '# the builder was here\n');
    const { ctx, refusals } = unpinned();

    expect(await ensureWorktreeWhole(ctx, batch, new AbortController().signal)).toBe('refused');

    expect(refusals.map((r) => r.detail.kind)).toEqual(['unpinned']);
    expect(worktreePaths()).toEqual([realpathSync(h.repo), wt]);
    expect(readFileSync(join(wt, 'README.md'), 'utf8')).toBe('# the builder was here\n');
    expect(h.cards()).toEqual([]);
  });

  it(
    'reopens a FAILED worktree batch only after making its worktree whole: on Retry with unfinished work, when a fix task joins it, and on a workstream Retry through the cut queue',
    async () => {
      // Retry of a batch with unfinished work.
      {
        const { batch, ws } = await opened(h);
        const wt = pathOf(batch);
        h.state.write((c) =>
          transitionBatch(c, batch.id, { to: 'FAILED', patch: { failure: 'wrong_branch' } }),
        );
        rmSync(wt, { recursive: true, force: true });
        const ticks = h.ticks.count;

        expect(h.shipper.ship(batch.id).state).toBe('FAILED');
        await h.jobs.idle();

        expect(getBatch(h.store.db, batch.id)).toMatchObject({ state: 'OPEN', failure: null });
        expect(gitIn(wt, 'branch', '--show-current')).toBe(batch.branch);
        expect(readFileSync(join(wt, 'node_modules', 'pkg', 'index.js'), 'utf8')).toBe(
          'module.exports = 1;\n',
        );
        expect(getWorkstream(h.store.db, ws.id).state).toBe('QUEUED');
        expect(h.ticks.count).toBeGreaterThan(ticks);
        expect(h.cards()).toEqual([]);
      }

      // A fix task joining a batch whose work finished.
      {
        const { batch, ws } = await failedAfterWork();
        const wt = pathOf(batch);
        rmSync(wt, { recursive: true, force: true });
        const fix = h.addTask('Fix', { areas: ['ui'] });

        const answered = h.starter.startBatch(h.project.id, {
          title: 'Fix',
          taskIds: [fix.id],
          batchId: batch.id,
        });
        expect(answered.map((b) => [b.id, b.state])).toEqual([[batch.id, 'FAILED']]);
        await h.jobs.idle();

        expect(getBatch(h.store.db, batch.id)).toMatchObject({ state: 'OPEN', failure: null });
        expect(listWorkstreams(h.store.db, { batchId: batch.id }).map((w) => w.taskId)).toEqual([
          ws.taskId,
          fix.id,
        ]);
        expect(gitIn(wt, 'branch', '--show-current')).toBe(batch.branch);
        expect(existsSync(join(wt, 'src', 'api', 'alpha.txt'))).toBe(true);
        expect(h.cards()).toEqual([]);
      }

      // A workstream's Retry, answered on its card.
      const { batch, ws } = await opened(h);
      const wt = pathOf(batch);
      h.settle(ws.id, 'FAILED');
      h.state.write((c) =>
        transitionBatch(c, batch.id, { to: 'FAILED', patch: { failure: 'gate_failed' } }),
      );
      rmSync(wt, { recursive: true, force: true });
      const inbox = createInboxService({
        state: h.state,
        onParkedAnswer: () => undefined,
        onFlagAnswer: createBatchCardAnswers({
          // As the composition root builds it.
          retry: (id) => {
            const retried = retryWorkstream(h.state, id);
            if (retried.batchId !== null) h.starter.reopen(retried.batchId);
          },
          shipper: h.shipper,
        }),
      });
      const fields = batchCardFields({ id: ws.id, batchId: batch.id });
      if (!fields) throw new Error('a batch member gets card actions');
      const card = inbox.flag({
        tier: 'ask',
        urgency: 'high',
        closesWhen: { by: 'answer' },
        decision: decidedByBuilder(BuilderOwns.OutOfMoves),
        projectId: h.project.id,
        workstreamId: ws.id,
        title: 'Workstream failed: Alpha',
        body: 'The gate failed',
        ...fields,
      });

      inbox.answer(card.id, { choice: 'Retry' });
      expect(getWorkstream(h.store.db, ws.id).state).toBe('QUEUED');
      expect(getBatch(h.store.db, batch.id).state).toBe('FAILED');
      await h.jobs.idle();

      expect(getBatch(h.store.db, batch.id)).toMatchObject({ state: 'OPEN', failure: null });
      expect(gitIn(wt, 'branch', '--show-current')).toBe(batch.branch);
    },
    LOOP_TIMEOUT,
  );
});

describe('Abandon of a worktree batch', () => {
  // The rule that saves files is off here: these cases are about the card a kept worktree raises.
  beforeEach(() => {
    h.askBeforeSaving();
  });

  it('removes a clean worktree and clears its path', async () => {
    const { batch } = await opened(h);
    const wt = pathOf(batch);
    const tip = await commitIn(h, batch, 'src/api/alpha.txt');
    expect(h.shipper.abandon(batch.id).state).toBe('ABANDONED');
    await h.jobs.idle();
    expect(getBatch(h.store.db, batch.id).worktreePath).toBeNull();
    expect(existsSync(wt)).toBe(false);
    expect(worktreePaths()).toEqual([realpathSync(h.repo)]);
    expect(h.git$('branch', '--list', batch.branch ?? '')).toBe('');
    expect(h.git$('rev-parse', `refs/10db/abandoned/${batch.id}`)).toBe(tip);
    expect(h.cards()).toEqual([]);
  });

  it('keeps a dirty worktree and its path, from Abandon and from retireWorktree itself, and names it with --force --force and every git-ignored file that command removes', async () => {
    ignore('.env', '*.tsbuildinfo');
    const { batch } = await opened(h);
    const wt = pathOf(batch);
    writeFileSync(join(wt, 'notes.txt'), 'not committed\n');
    write(wt, ['.env', 'tsconfig.tsbuildinfo']);
    h.shipper.abandon(batch.id);
    await h.jobs.idle();
    expect(getBatch(h.store.db, batch.id)).toMatchObject({
      state: 'ABANDONED',
      worktreePath: wt,
    });
    expect(readFileSync(join(wt, 'notes.txt'), 'utf8')).toBe('not committed\n');
    expect(worktreePaths()).toEqual([realpathSync(h.repo), wt]);
    const kept = h.only(h.cards());
    expect(kept.title).toContain('given-up task');
    expect(kept.body).toContain('- notes.txt');
    expect(kept.body).toContain('- .env');
    expect(kept.body).toContain('- tsconfig.tsbuildinfo');
    expect(kept.body).toContain(`git -C '${h.repo}' worktree remove --force --force '${wt}'`);

    // retireWorktree itself, asked again, keeps it for the uncommitted change alone.
    expect(await retireWorktree(h.ctx, batch.id)).toEqual({
      kind: 'kept',
      reason: 'changes',
      paths: ['notes.txt'],
    });
    expect(getBatch(h.store.db, batch.id).worktreePath).toBe(wt);
    expect(worktreePaths()).toEqual([realpathSync(h.repo), wt]);
    expect(readFileSync(join(wt, 'notes.txt'), 'utf8')).toBe('not committed\n');
  });

  it('keeps a clean worktree git no longer trusts, and removes nothing', async () => {
    const { batch } = await opened(h);
    const wt = pathOf(batch);
    h.state.write((c) => transitionBatch(c, batch.id, { to: 'ABANDONED' }));
    const { ctx, refusals } = unpinned();

    await retireWorktree(ctx, batch.id);

    expect(refusals.map((r) => r.detail.kind)).toEqual(['unpinned']);
    expect(getBatch(h.store.db, batch.id).worktreePath).toBe(wt);
    expect(worktreePaths()).toEqual([realpathSync(h.repo), wt]);
    expect(existsSync(join(wt, 'README.md'))).toBe(true);
  });
});

describe('a finished worktree with git-ignored files', () => {
  // With the rule set to ask, today's card is raised; saving the files is the next describe's.
  beforeEach(() => {
    h.askBeforeSaving();
  });

  const keptTitle = () => 'A finished task copy holds ignored files of yours';

  /** The open cards and posted notices since `before` was taken. */
  const since = (before: { cards: Set<string>; notices: number }) => ({
    cards: h.cards().filter((c) => !before.cards.has(c.id)),
    notices: h.notices().slice(before.notices),
  });
  const mark = () => ({ cards: new Set(h.cards().map((c) => c.id)), notices: h.notices().length });

  const cases: {
    name: string;
    to: 'CLOSED' | 'ABANDONED';
    patterns?: string[];
    /** Files committed in the worktree before the loose ones are written. */
    tracked?: string[];
    files: string[];
    /** The files the card lists; null when the worktree goes. */
    kept: string[] | null;
  }[] = [
    { name: 'a hand-made .env', to: 'CLOSED', files: ['.env'], kept: ['.env'] },
    {
      name: 'a local file in a directory git does not track',
      to: 'ABANDONED',
      files: ['apps/web/.env.local'],
      kept: ['apps/web/.env.local'],
    },
    {
      name: 'only build output in an ignored directory',
      to: 'CLOSED',
      files: ['dist/out.js'],
      kept: null,
    },
    { name: "only Finder's .DS_Store", to: 'CLOSED', files: ['src/.DS_Store'], kept: null },
    {
      name: 'only a Rust target/ directory',
      to: 'CLOSED',
      patterns: ['target/'],
      files: ['apps/desktop/src-tauri/target/debug/app'],
      kept: null,
    },
    {
      name: 'only the seeded node_modules',
      to: 'ABANDONED',
      files: ['node_modules/x/i.js'],
      kept: null,
    },
    {
      name: 'files of the seeded node_modules ignored one by one',
      to: 'CLOSED',
      patterns: ['*.js'],
      files: ['node_modules/x/i.js'],
      kept: null,
    },
    {
      name: "only the gate's typecheck build info",
      to: 'CLOSED',
      patterns: ['*.tsbuildinfo'],
      files: ['tsconfig.tsbuildinfo', 'apps/web/tsconfig.tsbuildinfo'],
      kept: null,
    },
    {
      name: "only a commit hook's eslint cache",
      to: 'ABANDONED',
      patterns: ['.eslintcache'],
      files: ['.eslintcache'],
      kept: null,
    },
    {
      name: 'a file in an output directory ignored file by file',
      to: 'CLOSED',
      patterns: ['*.js'],
      files: ['dist/out.js'],
      kept: ['dist/out.js'],
    },
    {
      name: 'a local env file in a tracked directory named like build output',
      to: 'CLOSED',
      patterns: ['.env*'],
      tracked: ['packages/coverage/index.ts'],
      files: ['packages/coverage/.env.local'],
      kept: ['packages/coverage/.env.local'],
    },
    {
      name: 'a hand-made .env beside build output',
      to: 'CLOSED',
      patterns: ['.env', '*.tsbuildinfo', '.eslintcache'],
      files: ['.env', 'tsconfig.tsbuildinfo', '.eslintcache'],
      kept: ['.env'],
    },
    {
      name: 'a log outside any build-output directory',
      to: 'CLOSED',
      patterns: ['*.log'],
      files: ['debug.log'],
      kept: ['debug.log'],
    },
  ];

  it(
    'keeps a finished worktree for the git-ignored files a person made, and removes one that holds only build output',
    async () => {
      // One batch per case in one repository; a kept worktree stays beside the next case's.
      for (const { name, to, patterns, tracked, files, kept } of cases) {
        ignore(...(patterns ?? ['.env', '.env.*', '.DS_Store', 'dist/', 'node_modules/']));
        const others = worktreePaths();
        const before = mark();
        const { batch } = await opened(h);
        const wt = pathOf(batch);
        for (const file of tracked ?? []) await commitIn(h, batch, file);
        write(wt, files);
        h.state.write((c) => {
          if (to === 'CLOSED') transitionBatch(c, batch.id, { to: 'SHIPPING' });
          transitionBatch(c, batch.id, { to });
        });

        const outcome = await retireWorktree(h.ctx, batch.id);
        const now = since(before);

        if (kept === null) {
          expect.soft(outcome, name).toEqual({ kind: 'retired' });
          expect.soft(getBatch(h.store.db, batch.id).worktreePath, name).toBeNull();
          expect.soft(worktreePaths(), name).toEqual(others);
          // An abandoned batch's branch, with nothing on it, is deleted and a notice says so.
          expect.soft(now.cards, name).toEqual([]);
          expect
            .soft(
              now.notices.map((n) => n.line),
              name,
            )
            .toEqual(
              to === 'ABANDONED' && (tracked ?? []).length === 0
                ? [`"${batch.title}" given up: ${batch.branch ?? ''} deleted`]
                : [],
            );
          continue;
        }
        expect.soft(outcome, name).toEqual({ kind: 'kept', reason: 'ignored', paths: kept });
        expect.soft(getBatch(h.store.db, batch.id).worktreePath, name).toBe(wt);
        expect.soft(worktreePaths().sort(), name).toEqual([...others, wt].sort());
        for (const file of files)
          expect.soft(readFileSync(join(wt, file), 'utf8'), `${name}: ${file}`).toBe('local\n');
        expect.soft(now.cards, name).toHaveLength(1);
        const card = now.cards[0];
        expect.soft(card?.title, name).toBe(keptTitle());
        for (const file of files)
          if (kept.includes(file))
            expect.soft(card?.body, `${name}: ${file}`).toContain(`- ${file}`);
          else expect.soft(card?.body, `${name}: ${file}`).not.toContain(file);
        expect
          .soft(card?.body, name)
          .toContain(`git -C '${h.repo}' worktree remove --force --force '${wt}'`);
      }
    },
    LOOP_TIMEOUT,
  );

  it("keeps a shipped batch's worktree that holds a .env, and raises one card however often it retires", async () => {
    ignore('.env');
    const { batch, ws } = await opened(h);
    const wt = pathOf(batch);
    await commitIn(h, batch, 'src/api/alpha.txt');
    write(wt, ['.env']);
    h.settle(ws.id, 'DONE');
    h.shipper.checkBatch(batch.id);
    await h.jobs.idle();
    expect(getBatch(h.store.db, batch.id)).toMatchObject({ state: 'SHIPPED', worktreePath: wt });
    await retireWorktree(h.ctx, batch.id);
    expect(worktreePaths()).toEqual([realpathSync(h.repo), wt]);
    expect(h.only(h.cards()).title).toBe(keptTitle());
    // The rule's asking left it to the builder, so the card counts as sent up by that rule.
    const stats = ruleStats(h.store.db, { projectId: h.project.id, now: new Date() });
    expect(stats.find((r) => r.rule === DecisionRule.WorktreeLeftovers)?.sentUp).toBe(1);
  });

  it('keeps a worktree whose git dir 10db will not read through, with a card, and removes nothing', async () => {
    ignore('.env');
    const { batch } = await opened(h);
    const wt = pathOf(batch);
    write(wt, ['.env']);
    // `git worktree repair` under `worktree.useRelativePaths=true` leaves a relative gitfile.
    const gitDir = readFileSync(join(wt, '.git'), 'utf8')
      .replace(/^gitdir: /, '')
      .trim();
    writeFileSync(join(wt, '.git'), `gitdir: ${relative(wt, gitDir)}\n`);
    h.state.write((c) => {
      transitionBatch(c, batch.id, { to: 'SHIPPING' });
      transitionBatch(c, batch.id, { to: 'CLOSED' });
    });

    expect(await retireWorktree(h.ctx, batch.id)).toEqual({
      kind: 'kept',
      reason: 'unreadable',
      paths: [],
    });

    expect(getBatch(h.store.db, batch.id).worktreePath).toBe(wt);
    expect(readFileSync(join(wt, '.env'), 'utf8')).toBe('local\n');
    const card = h.only(h.cards());
    expect(card.title).toBe("A finished task's copy can't be read, so 10db kept it");
    expect(card.body).toContain(`git -C '${h.repo}' worktree remove --force --force '${wt}'`);
  });

  it('withdraws the card for a worktree kept for git-ignored files or uncommitted changes once the worktree is removed', async () => {
    ignore('.env');
    const kinds: { name: string; to: 'CLOSED' | 'ABANDONED'; files: string[]; why: string }[] = [
      {
        name: 'git-ignored files',
        to: 'CLOSED',
        files: ['.env'],
        why: 'ignored files',
      },
      {
        name: 'uncommitted changes',
        to: 'ABANDONED',
        files: ['notes.txt'],
        why: 'given-up task',
      },
    ];
    for (const { name, to, files, why } of kinds) {
      const before = h.notices().length;
      const { batch } = await opened(h);
      const wt = pathOf(batch);
      write(wt, files);
      h.state.write((c) => {
        if (to === 'CLOSED') transitionBatch(c, batch.id, { to: 'SHIPPING' });
        transitionBatch(c, batch.id, { to });
      });
      expect.soft((await retireWorktree(h.ctx, batch.id)).kind, name).toBe('kept');
      expect.soft(h.only(h.cards()).title, name).toContain(why);

      for (const file of files) rmSync(join(wt, file));
      expect.soft(await retireWorktree(h.ctx, batch.id), name).toEqual({ kind: 'retired' });

      // Only the note that an abandoned batch's empty branch was deleted is left, and it is a notice.
      expect.soft(h.cards(), name).toEqual([]);
      expect
        .soft(
          h
            .notices()
            .slice(before)
            .map((n) => n.line),
          name,
        )
        .toEqual(
          to === 'ABANDONED' ? [`"${batch.title}" given up: ${batch.branch ?? ''} deleted`] : [],
        );
    }
  });
});

describe('a finished worktree whose own files are saved first', () => {
  /** The folder a save made for the batch under the kept root, and the files it holds. */
  const savedFor = (batch: BatchDto): { dir: string; files: string[] } | null => {
    const parent = join(h.keptRoot, batch.id);
    if (!existsSync(parent)) return null;
    const [stamp] = readdirSync(parent);
    if (stamp === undefined) return null;
    const dir = join(parent, stamp);
    return {
      dir,
      files: readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => relative(dir, join(e.parentPath, e.name)))
        .sort(),
    };
  };

  /** Closes the batch the way a shipped one ends, so the next `retireWorktree` finds it finished. */
  const close = (batch: BatchDto): void => {
    h.state.write((c) => {
      transitionBatch(c, batch.id, { to: 'SHIPPING' });
      transitionBatch(c, batch.id, { to: 'CLOSED' });
    });
  };

  const savedNotices = () => h.notices().filter((n) => n.key.startsWith('worktree-saved:'));

  it("saves a shipped batch's .env under the kept folder, verified, then removes the worktree with one notice and no card", async () => {
    ignore('.env', '.env.shared', '*.tsbuildinfo');
    const { batch, ws } = await opened(h);
    const wt = pathOf(batch);
    await commitIn(h, batch, 'src/api/alpha.txt');
    // A hand-made .env, a copy of a file the checkout holds, and build info the gate writes again.
    write(wt, ['.env.shared', 'tsconfig.tsbuildinfo']);
    writeFileSync(join(h.repo, '.env.shared'), 'local\n');
    writeFileSync(join(wt, '.env'), 'secret\n');
    chmodSync(join(wt, '.env'), 0o600);
    h.settle(ws.id, 'DONE');
    h.shipper.checkBatch(batch.id);
    await h.jobs.idle();

    expect(getBatch(h.store.db, batch.id)).toMatchObject({ state: 'SHIPPED', worktreePath: null });
    expect(existsSync(wt)).toBe(false);
    expect(worktreePaths()).toEqual([realpathSync(h.repo)]);
    const saved = savedFor(batch);
    expect(saved?.files).toEqual(['.env']);
    expect(readFileSync(join(saved?.dir ?? '', '.env'), 'utf8')).toBe('secret\n');
    expect(statSync(join(saved?.dir ?? '', '.env')).mode & 0o777).toBe(0o600);
    const notice = h.only(savedNotices());
    expect(notice.key).toBe(`worktree-saved:${wt}`);
    expect(notice.line).toBe('Saved 1 file from a finished worktree and removed it');
    expect(notice.decision).toMatchObject({ by: 'rule', rule: 'worktree-leftovers' });
    expect(h.cards()).toEqual([]);
  });

  it('removes a worktree whose leftovers all have copies in the checkout or are rewritten, saving nothing', async () => {
    ignore('.env.shared', '*.tsbuildinfo');
    const { batch } = await opened(h);
    const wt = pathOf(batch);
    write(wt, ['.env.shared', 'tsconfig.tsbuildinfo']);
    writeFileSync(join(h.repo, '.env.shared'), 'local\n');
    close(batch);

    expect(await retireWorktree(h.ctx, batch.id)).toEqual({ kind: 'retired' });

    expect(existsSync(wt)).toBe(false);
    expect(savedFor(batch)).toBeNull();
    expect(savedNotices()).toEqual([]);
    expect(h.cards()).toEqual([]);
  });

  it("keeps the worktree and raises today's card when the copy can't be made", async () => {
    ignore('.env');
    const { batch } = await opened(h);
    const wt = pathOf(batch);
    write(wt, ['.env']);
    close(batch);
    // The kept folder's parent can't take a new folder, so the save fails before it copies anything.
    const parent = dirname(h.keptRoot);
    chmodSync(parent, 0o500);
    try {
      expect(await retireWorktree(h.ctx, batch.id)).toEqual({
        kind: 'kept',
        reason: 'ignored',
        paths: ['.env'],
      });
    } finally {
      chmodSync(parent, 0o700);
    }

    expect(getBatch(h.store.db, batch.id).worktreePath).toBe(wt);
    expect(readFileSync(join(wt, '.env'), 'utf8')).toBe('local\n');
    expect(h.only(h.cards()).title).toBe('A finished task copy holds ignored files of yours');
    expect(savedNotices()).toEqual([]);
  });

  it("copies nothing and raises today's card when the rule is set to ask", async () => {
    ignore('.env');
    h.askBeforeSaving();
    const { batch } = await opened(h);
    const wt = pathOf(batch);
    write(wt, ['.env']);
    close(batch);

    expect((await retireWorktree(h.ctx, batch.id)).kind).toBe('kept');

    expect(getBatch(h.store.db, batch.id).worktreePath).toBe(wt);
    expect(existsSync(h.keptRoot)).toBe(false);
    expect(h.only(h.cards()).title).toContain('ignored files');
  });
});
