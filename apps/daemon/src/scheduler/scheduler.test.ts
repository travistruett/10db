import { join } from 'node:path';
import { createDeliveryJobs, createKeptWorkGate } from '../delivery';
import { createFolderHold, type FolderHold } from '../folder-hold';
import { rmSync } from 'node:fs';
import {
  ConversationOwnerKind,
  ConversationProfile,
  ConversationState,
  DecisionRule,
  mintId,
  QUEUE_WAIT_LINE_MAX,
  type AccountId,
  type BatchId,
  type BatchState,
  type ChatId,
  type ProjectId,
  type WorkstreamDto,
  type WorkstreamId,
} from '@10db/contracts';
import {
  acquireClaims,
  activeClaims,
  countLanes,
  insertPass,
  insertChat,
  insertConversation,
  insertSession,
  countMidSession,
  createTestStore,
  listBoardColumns,
  listInbox,
  patchAccount,
  recordAccountSecret,
  seedAccount,
  moveTask,
  getWorkstream,
  getWorkstreamRow,
  advanceTakeOut,
  endPassTurn,
  insertBatch,
  insertCopySetupTask,
  insertOnboardingTask,
  insertBuilderMessage,
  insertPassTurn,
  insertTakeOut,
  insertTask,
  insertWorkstream,
  leavePass,
  markTaskMessagesDelivered,
  patchBatch,
  patchWorkstream,
  settlePassTurn,
  releaseClaims,
  runNext,
  schema,
  seedProject,
  setRuleAsking,
  setTaskStatus,
  setWorkstreamNotice,
  holdForMerge,
  transitionBatch,
  transitionWorkstream,
  type ClaimRequest,
  FOLDER_CLAIM,
  listEventsAfter,
  patchTask,
  type Store,
} from '@10db/db';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { seedSpend, tempDir, waitFor, type TempDir } from '../../test/fixtures';
import {
  createAccountPauses,
  createAccountRuntime,
  createStartFailures,
  createModelListWait,
  MODEL_LIST_WAIT_MS,
  type AccountPauses,
  type ModelListWait,
  type AccountRuntime,
} from '../accounts';
import { ManualClock } from '../clock';
import { ClaimWaits, parkedClaims, parkOnClaim } from '../mcp';
import { createEventBus, createStateStore, type EventBus, type StateStore } from '../events';
import { createGit, GitTrustError, memoryPinStore } from '../git';
import { createInboxService, type InboxService } from '../inbox';
import { createStatusService } from '../status';
import { silentLogger } from '../log';
import { recoverOnStartup, systemProcesses } from '../recovery';
import { createSelfUpdate } from '../self-update';
import { createStallSweep } from '../stalls';
import { createQueueWaits, createScheduler } from './index';

let store: Store;
let close: () => void;
let state: StateStore;
let bus: EventBus;
let folderHold: FolderHold;
let clock: ManualClock;
let launched: { id: WorkstreamId; fence: number }[];
/** The warm sessions the scheduler asked the runner to close. */
let closed: WorkstreamId[];
let inbox: InboxService;
let pauses: AccountPauses;
let accounts: AccountRuntime;
let running: Set<WorkstreamId>;
let branchOf: Map<string, string | null>;
/** Checkouts whose git the daemon refuses; their refusal raised its own card. */
let refusedRepos: Set<string>;
let branchReads: string[];
/** While set, a branch read waits for it: a tick stays inside `branchSnapshot`. */
let branchGate: Promise<void> | null;
let prepared: { accountId: AccountId; projectId: ProjectId }[];
/** The accounts the scheduler asked to have their model list read, as a session was about to start on them. */
let listed: AccountId[];
let wrongBranch: { batchId: string; current: string | null }[];
let restoredBranch: BatchId[];
let wrongBranchAt: string[];
let missing: { batchId: string; path: string }[];
/** Whether the Mac is overloaded, as the scheduler's `held` reads it. */
let held: boolean;
/** Whether the load is the only hold on while `held` is true, as the scheduler's `heldOnlyForLoad` reads it. */
let heldOnlyForLoad: boolean;
/** The account whose browser sign-in holds the slot, as the scheduler's `connecting` reads it. */
let connecting: AccountId | null;
/** Holds an account's queued work while its model profiles are missing, as the runner does. */
let modelWait: ModelListWait;

beforeEach(() => {
  held = false;
  heldOnlyForLoad = false;
  connecting = null;
  clock = new ManualClock(new Date(2026, 9, 20, 12));
  ({ store, close } = createTestStore(() => clock.now()));
  bus = createEventBus();
  state = createStateStore(store, bus);
  folderHold = createFolderHold({ state, bus });
  inbox = createInboxService({ state, onParkedAnswer: () => undefined });
  pauses = createAccountPauses({
    state,
    clock,
    inbox,
    stopAccount: () => Promise.resolve(),
    onResume: () => undefined,
  });
  modelWait = createModelListWait({
    db: store.db,
    clock,
    inbox,
    status: createStatusService({ clock, onChange: () => undefined }),
    logger: silentLogger,
    onReleased: () => undefined,
  });
  accounts = createAccountRuntime({
    state,
    clock,
    inbox,
    pauses,
    defaultPauseMs: 30 * 60_000,
    startFailures: createStartFailures({ db: state.db, inbox }),
    outages: { noted: () => undefined, holds: () => false },
  });
  launched = [];
  closed = [];
  running = new Set();
  branchOf = new Map();
  refusedRepos = new Set();
  branchReads = [];
  branchGate = null;
  wrongBranch = [];
  restoredBranch = [];
  wrongBranchAt = [];
  missing = [];
  prepared = [];
  listed = [];
});
afterEach(() => {
  close();
});

function scheduler(
  caps = { global: 4 },
  awaited: ReadonlySet<WorkstreamId> = new Set(),
  // The launch rule for saved Workbench work is the delivery harness's (kept-work-start.test.ts).
  keptWork: { ready(run: WorkstreamDto): boolean } = { ready: () => true },
  waits?: ReturnType<typeof createQueueWaits>,
  claimWaits?: ClaimWaits,
  parks?: NonNullable<Parameters<typeof createScheduler>[0]['parks']>,
  updateHold?: () => string | null,
) {
  return createScheduler({
    ...(parks ? { parks } : {}),
    ...(waits ? { waits } : {}),
    ...(updateHold ? { updateHold } : {}),
    ...(claimWaits ? { awaitedClaims: () => claimWaits.awaitedClaims() } : {}),
    folderHold,
    keptWork,
    state,
    clock,
    caps,
    awaitedHolders: () => awaited,
    held: () => held,
    heldOnlyForLoad: () => heldOnlyForLoad,
    modelWait,
    connecting: () => (connecting === null ? null : { accountId: connecting }),
    instanceId: 'daemon-1',
    leaseMs: 60_000,
    tickMs: 2_000,
    logger: silentLogger,
    runner: {
      launch: (id, fence) => {
        launched.push({ id, fence });
      },
      isRunning: (id) => running.has(id),
      closeWarm: (id) => {
        closed.push(id);
        return Promise.resolve();
      },
    },
    accounts: {
      ...accounts,
      prepare: (account, projectId) => {
        prepared.push({ accountId: account.id, projectId });
      },
      readList: (id) => {
        listed.push(id);
      },
    },
    branches: {
      currentBranch: (repo) => {
        branchReads.push(repo);
        if (refusedRepos.has(repo))
          return Promise.reject(
            new GitTrustError(repo, {
              kind: 'moved',
              pinned: '/a/.git',
              found: '/b/.git',
              pin: {
                gitDir: '/a/.git',
                commonDir: '/a/.git',
                id: '1:2/1:2',
                fetchUrl: null,
                pushUrl: null,
              },
              candidate: {
                gitDir: '/b/.git',
                commonDir: '/b/.git',
                id: '1:2/1:2',
                fetchUrl: null,
                pushUrl: null,
              },
            }),
          );
        return (branchGate ?? Promise.resolve()).then(() => branchOf.get(repo) ?? null);
      },
    },
    onWrongBranch: (batch, current, checkout) => {
      wrongBranch.push({ batchId: batch.id, current });
      wrongBranchAt.push(checkout);
    },
    onWorktreeMissing: (batch, path) => {
      missing.push({ batchId: batch.id, path });
    },
    onBranchRestored: (batch) => {
      restoredBranch.push(batch.id);
    },
  });
}

function queue(
  projectOverrides = {},
  areas = ['api'],
  dependsOn: Parameters<typeof insertTask>[2]['dependsOn'] = [],
) {
  const project = seedProject(store, projectOverrides);
  return add(project, areas, dependsOn);
}
function add(
  project: ReturnType<typeof seedProject>,
  areas: string[],
  dependsOn: Parameters<typeof insertTask>[2]['dependsOn'] = [],
) {
  const task = state.write((ctx) =>
    insertTask(ctx, project.id, { title: 't', acceptanceCriteria: ['x'], areas, dependsOn }),
  );
  return {
    project,
    task,
    workstream: state.write((ctx) =>
      insertWorkstream(ctx, task.id, { first: { model: 'claude-sonnet-5-5', effort: 'medium' } }),
    ),
  };
}

function pause(project: ReturnType<typeof seedProject>): void {
  pauses.pause(
    project.accountId,
    { reason: 'usage_limit', until: new Date(clock.now().getTime() + 60_000) },
    {
      projectId: project.id,
      card: {
        tier: 'ask',
        urgency: 'high',
        closesWhen: { by: 'answer' },
        decision: { decider: 'builder', owns: 'money' },
        title: 't',
        body: 'b',
        foldKey: 'k',
        detail: {},
      },
    },
  );
}

function moveWorkstream(id: WorkstreamId, to: 'STARTING' | 'FAILED' | 'CANCELLED' | 'QUEUED') {
  state.write((ctx) => transitionWorkstream(ctx, id, { to, fence: null }));
}

/** The restart side of a stall sweep whose runs the scheduler tests never restart. */
const noRestarts = {
  restart: () => Promise.resolve('not_active' as const),
  isRestarting: () => false,
  isRunning: () => true,
  maxRecoveryAttempts: 3,
};

describe('scheduler', () => {
  it('launches nothing while held, queued work and awaited holders alike, and launches it once released', async () => {
    const waiting = queue();
    queue();
    held = true;
    const waits = createQueueWaits({ state, clock });
    const s = scheduler(
      { global: 4 },
      new Set([waiting.workstream.id]),
      undefined,
      waits,
      undefined,
      undefined,
      () => '“Add billing”',
    );
    expect(await s.tick()).toBe(0);
    expect(launched).toEqual([]);
    // A hold for a waiting update names the update and what it waits on, not the busy Mac.
    expect(waits.get(waiting.workstream.id)).toMatchObject({
      kind: 'update',
      line: expect.stringContaining('“Add billing”') as string,
    });
    held = false;
    expect(await s.tick()).toBe(2);
  });

  it('leaves the queued work of an account waiting for its model list alone, and launches it once the wait ends', async () => {
    const keyed = seedAccount(store, { kind: 'anthropic_api_key', label: 'Keyed' });
    state.write((ctx) => recordAccountSecret(ctx, keyed.id, 'sha256:0000000000000000'));
    const waiting = queue();
    const other = queue({ accountId: keyed.id });
    modelWait.hold({ id: waiting.project.accountId, label: 'Waiting' });
    const s = scheduler();
    expect(await s.tick()).toBe(1);
    expect(launched.map((l) => l.id)).toEqual([other.workstream.id]);
    // The held row is not claimed on any later tick either: it stays QUEUED, with no state changes.
    expect(await s.tick()).toBe(0);
    expect(getWorkstream(store.db, waiting.workstream.id).state).toBe('QUEUED');
    clock.advance(MODEL_LIST_WAIT_MS);
    expect(await s.tick()).toBe(1);
    expect(launched.map((l) => l.id)).toEqual([other.workstream.id, waiting.workstream.id]);
  });

  it('starts nothing on the account whose sign-in is under way, only there, and starts it once the sign-in is over', async () => {
    const sub = seedAccount(store, { kind: 'anthropic_api_key', label: 'Signing in' });
    state.write((ctx) => recordAccountSecret(ctx, sub.id, 'sha256:0000000000000000'));
    const signingIn = queue({ accountId: sub.id });
    const other = queue();
    connecting = sub.id;
    const s = scheduler();
    expect(await s.tick()).toBe(1);
    expect(launched.map((l) => l.id)).toEqual([other.workstream.id]);
    connecting = null;
    expect(await s.tick()).toBe(1);
    expect(launched.map((l) => l.id)).toEqual([other.workstream.id, signingIn.workstream.id]);
  });

  it('respects the global cap', async () => {
    queue();
    queue();
    queue();
    expect(await scheduler({ global: 2 }).tick()).toBe(2);
    expect(launched).toHaveLength(2);
  });

  describe('reading the queue', () => {
    /** The statements one tick runs once every run has been passed over and its wait recorded. */
    async function steadyTickQueries(
      s: ReturnType<typeof scheduler>,
      addRuns: () => void,
    ): Promise<number> {
      addRuns();
      await s.tick();
      const spy = vi.spyOn(store.db.$client, 'prepare');
      try {
        await s.tick();
        return spy.mock.calls.length;
      } finally {
        spy.mockRestore();
      }
    }

    it('reads in the same number of queries whether two runs wait for a claim or ten', async () => {
      const project = seedProject(store, { maxLanes: 16 });
      const s = scheduler({ global: 16 }, new Set(), undefined, createQueueWaits({ state, clock }));
      const few = await steadyTickQueries(s, () => {
        for (let i = 0; i < 2; i++) add(project, ['api']);
      });
      const many = await steadyTickQueries(s, () => {
        for (let i = 0; i < 8; i++) add(project, ['api']);
      });
      expect(launched).toHaveLength(1);
      expect(many).toBe(few);
    });

    it('reads in the same number of queries whether two runs wait for a lane or ten', async () => {
      const project = seedProject(store, { maxLanes: 16 });
      const s = scheduler({ global: 1 }, new Set(), undefined, createQueueWaits({ state, clock }));
      const few = await steadyTickQueries(s, () => {
        for (let i = 0; i < 2; i++) add(project, ['api']);
      });
      const many = await steadyTickQueries(s, () => {
        for (let i = 0; i < 8; i++) add(project, ['api']);
      });
      expect(launched).toHaveLength(1);
      expect(many).toBe(few);
    });
  });

  it('holds lanes across projects to the machine cap, read again at each tick', async () => {
    // Each project's folder takes one task at a time, so the lanes come from four projects.
    for (const name of ['one', 'two', 'three', 'four'])
      add(seedProject(store, { name, maxLanes: 2 }), ['api']);
    const caps = { global: 3 };
    const daemon = scheduler(caps);
    expect(await daemon.tick()).toBe(3);
    expect(await daemon.tick()).toBe(0);
    expect(launched).toHaveLength(3);
    caps.global = 4;
    expect(await daemon.tick()).toBe(1);
    expect(launched).toHaveLength(4);
  });

  describe('run next', () => {
    const press = (taskId: Parameters<typeof runNext>[1]) => {
      clock.advance(1_000);
      state.write((ctx) => runNext(ctx, taskId));
    };

    it('gives the one free lane to the task the builder put first, not the oldest', async () => {
      const a = queue();
      const b = queue();
      const c = queue();
      press(c.task.id);
      expect(await scheduler({ global: 1 }).tick()).toBe(1);
      expect(launched.map((l) => l.id)).toEqual([c.workstream.id]);
      // Once it holds a lane it no longer jumps the line: the rest keep the order they started in.
      expect(getWorkstream(store.db, c.workstream.id).runNextAt).toBeNull();
      moveWorkstream(c.workstream.id, 'CANCELLED');
      launched = [];
      await scheduler({ global: 1 }).tick();
      expect(launched.map((l) => l.id)).toEqual([a.workstream.id]);
      expect(getWorkstream(store.db, b.workstream.id).state).toBe('QUEUED');
    });

    describe('after a restart', () => {
      const restart = () =>
        recoverOnStartup({
          state,
          inbox,
          git: createGit(),
          processes: systemProcesses,
          jobs: createDeliveryJobs(silentLogger),
          clock: clock,
          maxRecoveryAttempts: 3,
          logger: silentLogger,
          cleanShutdown: true,
        });
      const interrupt = (id: WorkstreamId) => {
        moveWorkstream(id, 'STARTING');
        state.write((ctx) => transitionWorkstream(ctx, id, { to: 'RUNNING', fence: null }));
      };

      it('launches the workstream that was mid-session before tasks that never started, though it started after them', async () => {
        const a = queue();
        const b = queue();
        clock.advance(1_000);
        const interrupted = queue();
        interrupt(interrupted.workstream.id);

        const report = await restart();
        expect(report.requeued).toEqual([interrupted.workstream.id]);

        expect(await scheduler({ global: 1 }).tick()).toBe(1);
        expect(launched.map((l) => l.id)).toEqual([interrupted.workstream.id]);
        expect(getWorkstream(store.db, a.workstream.id).state).toBe('QUEUED');
        expect(getWorkstream(store.db, b.workstream.id).state).toBe('QUEUED');
        // The place is used up like a press: when it is queued again it waits in start order.
        expect(getWorkstream(store.db, interrupted.workstream.id).runNextAt).toBeNull();
      });

      it('keeps several interrupted workstreams in the order they started', async () => {
        const fresh = queue();
        const first = queue();
        clock.advance(1_000);
        const second = queue();
        clock.advance(1_000);
        const third = queue();
        for (const w of [third, first, second]) interrupt(w.workstream.id);

        await restart();

        await scheduler({ global: 4 }).tick();
        expect(launched.map((l) => l.id)).toEqual([
          first.workstream.id,
          second.workstream.id,
          third.workstream.id,
          fresh.workstream.id,
        ]);
      });

      it('still lets a press after the restart go ahead of a recovered workstream', async () => {
        const chosen = queue();
        clock.advance(1_000);
        const interrupted = queue();
        interrupt(interrupted.workstream.id);
        await restart();

        clock.advance(1_000);
        press(chosen.task.id);

        await scheduler({ global: 2 }).tick();
        expect(launched.map((l) => l.id)).toEqual([
          chosen.workstream.id,
          interrupted.workstream.id,
        ]);
      });
    });

    it('takes the latest press first when several tasks were pushed', async () => {
      const a = queue();
      const b = queue();
      queue();
      press(a.task.id);
      press(b.task.id);
      await scheduler({ global: 2 }).tick();
      expect(launched.map((l) => l.id)).toEqual([b.workstream.id, a.workstream.id]);
    });

    it('lets the next task run while the pushed one waits for its dependencies', async () => {
      const first = queue();
      const blocked = add(first.project, ['ui'], [first.task.id]);
      const other = queue();
      press(blocked.task.id);
      await scheduler({ global: 1 }).tick();
      // The pushed task isn't ready, so it takes no lane; the dependency it waits on goes first.
      expect(launched.map((l) => l.id)).toEqual([first.workstream.id]);
      expect(getWorkstream(store.db, other.workstream.id).state).toBe('QUEUED');
    });
  });

  it('respects a project lane limit and the account lane cap', async () => {
    const a = queue({ maxLanes: 1 });
    add(a.project, ['ui']);
    queue();
    queue();
    state.write((ctx) => patchAccount(ctx, a.project.accountId, { laneCap: 2 }));
    expect(await scheduler().tick()).toBe(2);
    expect(
      launched
        .map((l) => getWorkstreamRow(store.db, l.id).projectId)
        .filter((p) => p === a.project.id),
    ).toHaveLength(1);
  });

  // Value: protects=a queued run saying its own project is full; fails_when=it reads as a wait for any lane
  // while the Mac has room; why_new=escaped bug; no_claim=how the Board or the CLI lays the line out
  it('says a project’s own lanes are full while the Mac has room, and starts the run once one frees', async () => {
    const two = seedProject(store, { name: 'two', maxLanes: 2 });
    const one = seedProject(store, { name: 'one', maxLanes: 1 });
    const busy = add(two, ['api']);
    for (const run of [busy, add(two, ['ui']), add(one, ['api'])])
      moveWorkstream(run.workstream.id, 'STARTING');
    const third = add(two, ['api']);
    const second = add(one, ['ui']);
    const waits = createQueueWaits({ state, clock });
    const s = scheduler({ global: 4 }, new Set(), undefined, waits);
    expect(await s.tick()).toBe(0);
    expect(waits.get(third.workstream.id)).toMatchObject({
      kind: 'lane',
      line: 'for a free lane in this project: 2 of 2 lanes in use',
    });
    expect(waits.get(second.workstream.id)).toMatchObject({
      kind: 'lane',
      line: 'for a free lane in this project: 1 of 1 lane in use',
    });
    moveWorkstream(busy.workstream.id, 'FAILED');
    expect(await s.tick()).toBe(1);
    expect(launched.map((l) => l.id)).toEqual([third.workstream.id]);
  });

  // Value: protects=a claim wait names the exact reservation, and its time is that reservation's;
  // fails_when=the claim is dropped, or one holder's switch to another claim keeps the old time;
  // why_new=claims (core): an agent waits on what this says; no_claim=other waits keep their times.
  it('names the claim a run waits on, and times each claim of one holder on its own', async () => {
    // Names that differ only past a wait line's end, so the line can't tell them apart.
    const long = (end: string) => `${'x'.repeat(QUEUE_WAIT_LINE_MAX)}-${end}`;
    const [areaName, hazardName] = [long('api'), long('migrations')];
    const project = seedProject(store, {
      maxLanes: 4,
      areas: [
        { name: areaName, globs: ['src/api/**'] },
        { name: 'ui', globs: ['src/ui/**'] },
      ],
      hazards: [{ name: hazardName, globs: ['db/**'], commands: [], scope: 'project' }],
    });
    const holder = add(project, ['ui']);
    moveWorkstream(holder.workstream.id, 'STARTING');
    const retitle = (title: string) =>
      state.write((ctx) => patchTask(ctx, holder.task.id, { title }));
    const hold = (request: ClaimRequest) => {
      state.write((ctx) => {
        releaseClaims(ctx, holder.workstream.id);
        acquireClaims(ctx, {
          projectId: project.id,
          workstreamId: holder.workstream.id,
          requests: [request],
          leaseExpiresAt: new Date(clock.now().getTime() + 3_600_000).toISOString(),
        });
      });
    };
    const waiting = add(project, [areaName, hazardName]).workstream.id;
    const waits = createQueueWaits({ state, clock });
    const s = scheduler({ global: 4 }, new Set(), undefined, waits);
    const found = async () => {
      clock.advance(60_000);
      await s.tick();
      return waits.get(waiting);
    };

    retitle('Schema');
    hold({ kind: 'area', name: areaName });
    const area = await found();
    expect(area).toMatchObject({
      kind: 'claim',
      claim: { kind: 'area', name: areaName },
      on: { workstreamId: holder.workstream.id },
    });

    retitle('Tables');
    const retitled = await found();
    expect(retitled?.line).not.toBe(area?.line);
    expect(retitled?.since).toBe(area?.since);

    hold({ kind: 'hazard', name: hazardName });
    const hazard = await found();
    expect(hazard?.claim).toEqual({ kind: 'hazard', name: hazardName });
    expect(hazard?.line).toBe(retitled?.line);
    expect(hazard?.since).toBe(clock.now().toISOString());
    const sent = listEventsAfter(store.db, 0, 1000).filter(
      (event) => event.type === 'workstream.wait_changed' && event.entityId === waiting,
    );
    expect(sent.at(-1)?.data['wait']).toEqual(hazard);

    // The folder has no name of the project's to show.
    hold(FOLDER_CLAIM);
    expect((await found())?.claim).toEqual({ kind: 'folder' });

    state.write((ctx) => releaseClaims(ctx, holder.workstream.id));
    expect(await found()).toBeUndefined();
    expect(launched.map((l) => l.id)).toEqual([waiting]);
  });

  it('leaves PAUSED_LIMIT work alone while its account is paused', async () => {
    const a = queue();
    const s = scheduler();
    await s.tick();
    pause(a.project);
    state.write((ctx) => {
      transitionWorkstream(ctx, a.workstream.id, { to: 'PAUSED_LIMIT', fence: null });
    });
    launched = [];
    await s.tick();
    expect(getWorkstream(store.db, a.workstream.id).state).toBe('PAUSED_LIMIT');
    expect(launched).toEqual([]);
  });

  it('re-queues PAUSED_LIMIT work that outlived its account pause', async () => {
    const a = queue();
    const s = scheduler();
    await s.tick();
    pause(a.project);
    // The runner writes PAUSED_LIMIT after the pause's reset timer already fired.
    clock.advance(60_000);
    state.write((ctx) => {
      transitionWorkstream(ctx, a.workstream.id, { to: 'PAUSED_LIMIT', fence: null });
    });
    launched = [];

    running.add(a.workstream.id);
    await s.tick();
    expect(getWorkstream(store.db, a.workstream.id).state).toBe('PAUSED_LIMIT');

    running.clear();
    await s.tick();
    expect(launched.map((l) => l.id)).toEqual([a.workstream.id]);
    expect(getWorkstream(store.db, a.workstream.id).state).toBe('STARTING');
  });

  it('re-queues work whose account pause ended unnoticed, without a second transition', async () => {
    const a = queue();
    const s = scheduler();
    await s.tick();
    pause(a.project);
    state.write((ctx) => {
      transitionWorkstream(ctx, a.workstream.id, { to: 'PAUSED_LIMIT', fence: null });
    });
    // The machine slept through the pause's timer.
    pauses.stop();
    clock.advance(120_000);
    launched = [];
    await s.tick();
    expect(launched.map((l) => l.id)).toEqual([a.workstream.id]);
  });

  it('leaves queued work of a parked task alone', async () => {
    const { project, task, workstream: first } = queue();
    moveWorkstream(first.id, 'STARTING');
    moveWorkstream(first.id, 'FAILED');
    const second = state.write((ctx) =>
      insertWorkstream(ctx, task.id, { first: { model: 'claude-sonnet-5-5', effort: 'medium' } }),
    );
    moveWorkstream(second.id, 'CANCELLED');
    const column = listBoardColumns(store.db, project.id)[0];
    if (!column) throw new Error('no Icebox');
    state.write((ctx) => moveTask(ctx, task.id, { to: column.id, after: null, before: null }));
    // The retry route refuses this; the scheduler holds the line if a queue entry gets here anyway.
    moveWorkstream(first.id, 'QUEUED');
    expect(await scheduler().tick()).toBe(0);
    expect(getWorkstream(store.db, first.id).state).toBe('QUEUED');
  });

  it('launches a queued task a running task waits on for a claim, over every lane cap', async () => {
    const first = queue({ maxLanes: 2 });
    const second = add(first.project, ['api']);
    const holder = add(first.project, ['ui']);
    state.write((ctx) => patchAccount(ctx, first.project.accountId, { laneCap: 2 }));
    // Both lanes are held by tasks that wait inside request_claim for a claim the holder keeps.
    moveWorkstream(first.workstream.id, 'STARTING');
    moveWorkstream(second.workstream.id, 'STARTING');
    expect(await scheduler({ global: 2 }).tick()).toBe(0);
    expect(await scheduler({ global: 2 }, new Set([holder.workstream.id])).tick()).toBe(1);
    expect(launched.map((l) => l.id)).toEqual([holder.workstream.id]);
    expect(getWorkstream(store.db, holder.workstream.id).state).toBe('STARTING');
  });

  describe('claim waits between runs', () => {
    const lease = () => new Date(clock.now().getTime() + 60_000).toISOString();
    const claim = (id: WorkstreamId, project: { id: ProjectId }, name: string): void => {
      state.write((ctx) => {
        const held = acquireClaims(ctx, {
          projectId: project.id,
          workstreamId: id,
          requests: [{ kind: 'area', name }],
          leaseExpiresAt: lease(),
        });
        if (!held.ok) throw new Error(`${name} was not claimed`);
      });
    };
    const notices = (): { taskId: string; line: string }[] => {
      const out: { taskId: string; line: string }[] = [];
      bus.subscribe((event) => {
        const line = event.data['line'];
        if (event.type === 'notice.posted' && typeof line === 'string')
          out.push({ taskId: event.entityId, line });
      });
      return out;
    };
    const held = (id: WorkstreamId) =>
      activeClaims(store.db, id)
        .map((c) => c.name)
        .toSorted();

    it('frees a deadlock between a queued run and a running one: the queued run gives up its area at the next tick, and both finish', async () => {
      const a = queue({}, ['ui', 'api']);
      const b = add(a.project, ['api']);
      // Run A crashed while it held ui and is queued to resume; run B runs holding api.
      claim(a.workstream.id, a.project, 'ui');
      claim(b.workstream.id, a.project, 'api');
      moveWorkstream(b.workstream.id, 'STARTING');
      running.add(b.workstream.id);
      const posted = notices();
      const waits = new ClaimWaits();
      const wait = waits.join({
        state,
        inbox,
        projectId: a.project.id,
        workstreamId: b.workstream.id,
        kind: 'area',
        name: 'ui',
        reason: 'the ui flow',
        signal: new AbortController().signal,
        pollMs: 5,
        now: () => clock.now().getTime(),
        handOver: () => Promise.resolve([]),
        ownsFolderWork: () => Promise.resolve(false),
        reportRepeat: () => null,
      });
      expect(wait.state.heldBy).toBe(a.workstream.id);

      expect(await scheduler(undefined, undefined, undefined, undefined, waits).tick()).toBe(0);
      expect(held(a.workstream.id)).toEqual([]);
      await waitFor(() => held(b.workstream.id).includes('ui'));
      expect((await wait.done).granted).toBe(true);
      expect(getWorkstream(store.db, a.workstream.id).notice?.line).toContain('ui');
      // One Inbox line names both runs and the claim.
      expect(posted).toHaveLength(1);
      expect(posted[0]?.line).toContain('ui');

      state.write((ctx) => {
        for (const to of ['RUNNING', 'VERIFYING', 'DONE'] as const)
          transitionWorkstream(ctx, b.workstream.id, { to, fence: null });
        releaseClaims(ctx, b.workstream.id);
      });
      running.delete(b.workstream.id);
      expect(await scheduler(undefined, undefined, undefined, undefined, waits).tick()).toBe(1);
      expect(launched.map((l) => l.id)).toEqual([a.workstream.id]);
      expect(held(a.workstream.id)).toEqual(['api', 'folder', 'ui']);
    });

    // Value: protects=a failed lane run keeps the claims over its files until a park has them out, and Retry takes its areas again; fails_when=a queued lane takes claims over files still in Your folder, or Retry cannot take them back; why_new=core claims and recovery, the Ampsio incident where seven lanes sat behind one unanswered out-of-moves card; no_claim=a park that succeeds (the lane-park and engine tests) or the wording on screen.
    it('keeps the claims of a failed lane run whose park is held, so a queued lane waits, and takes them again on Retry', async () => {
      const failed = queue({}, ['api']);
      const waiter = add(failed.project, ['api']);
      claim(failed.workstream.id, failed.project, 'api');
      state.write((ctx) => {
        patchWorkstream(ctx, failed.workstream.id, null, {
          branch: 'main',
          laneBranch: '10db/lane-failed',
        });
        transitionWorkstream(ctx, failed.workstream.id, { to: 'STARTING', fence: null });
        transitionWorkstream(ctx, failed.workstream.id, { to: 'FAILED', fence: null });
      });
      // The project's folder is not a repository, so the park cannot move the files and is held.
      const jobs = createDeliveryJobs(silentLogger);
      const gate = createKeptWorkGate({ onWorkQueued: () => undefined });
      const parks = {
        ctx: {
          state,
          folderHold,
          jobs,
          logger: silentLogger,
          git: createGit({
            onRefused: () => undefined,
            worktreeRoot: join(failed.project.repoPath, 'worktrees'),
            pins: memoryPinStore(),
          }),
        },
        gate,
      };
      const s = scheduler(undefined, undefined, gate, undefined, undefined, parks);
      const posted = notices();

      expect(await s.tick()).toBe(0);
      // The sweep parked the failed run in the background and the park kept its claims.
      await waitFor(() => posted.length === 1 && !gate.isParking(failed.task.id));
      expect(held(failed.workstream.id)).toEqual(['api']);
      expect(launched).toEqual([]);

      // Retry queues the run again: it launches on the claims it kept; the waiter still waits.
      moveWorkstream(failed.workstream.id, 'QUEUED');
      expect(await s.tick()).toBe(1);
      expect(launched.map((l) => l.id)).toEqual([failed.workstream.id]);
      expect(held(failed.workstream.id)).toEqual(['api', 'folder']);
      expect(held(waiter.workstream.id)).toEqual([]);
    });

    // Value: protects=a claim held by a failed lane run whose park is still owed is a wait that ends, so the stall sweep raises no "finished" card; fails_when=the wait is marked endless for the seconds before the park releases the claims; why_new=escaped bug: Stuck cards raised for runs that were moving; no_claim=the park itself or the wording on screen.
    it('does not call a failed lane holder an endless wait while its park is still owed', async () => {
      const failed = queue({}, ['api']);
      const waiter = add(failed.project, ['api']);
      claim(failed.workstream.id, failed.project, 'api');
      state.write((ctx) => {
        patchWorkstream(ctx, failed.workstream.id, null, {
          branch: 'main',
          laneBranch: '10db/lane-failed',
        });
        transitionWorkstream(ctx, failed.workstream.id, { to: 'STARTING', fence: null });
        transitionWorkstream(ctx, failed.workstream.id, { to: 'FAILED', fence: null });
      });
      running.delete(failed.workstream.id);
      const waits = createQueueWaits({ state, clock });
      expect(await scheduler(undefined, undefined, undefined, waits).tick()).toBe(0);
      expect(waits.get(waiter.workstream.id)).toMatchObject({ kind: 'claim', endless: false });
      expect(waits.get(waiter.workstream.id)?.line).toContain('moving out of Your Folder');
    });

    // Value: protects=a new run of a task whose finished run still holds claims takes all of them; fails_when=the take-over releases a claim the old run took mid-session and does not take it again, leaving its files in the folder unclaimed; why_new=a claims defect found in review before merge (core claims); no_claim=a park that moves the files.
    it('gives a new run of a task every claim its finished run held, not only the ones it asks for', async () => {
      const old = queue({}, ['api']);
      claim(old.workstream.id, old.project, 'api');
      claim(old.workstream.id, old.project, 'ui');
      moveWorkstream(old.workstream.id, 'STARTING');
      moveWorkstream(old.workstream.id, 'FAILED');
      const next = state.write((ctx) =>
        insertWorkstream(ctx, old.task.id, {
          first: { model: 'claude-sonnet-5-5', effort: 'medium' },
        }),
      );

      expect(await scheduler().tick()).toBe(1);

      expect(launched.map((l) => l.id)).toEqual([next.id]);
      expect(held(next.id)).toEqual(['api', 'folder', 'ui']);
      expect(held(old.workstream.id)).toEqual([]);
    });

    it('keeps the finished run holding its claims when a take-over finds another claim taken, and launches on the next tick once it frees', async () => {
      const old = queue({}, ['api', 'ui']);
      const rival = add(old.project, ['ui']);
      claim(old.workstream.id, old.project, 'api');
      moveWorkstream(old.workstream.id, 'STARTING');
      moveWorkstream(old.workstream.id, 'FAILED');
      moveWorkstream(rival.workstream.id, 'STARTING');
      running.add(rival.workstream.id);
      const next = state.write((ctx) =>
        insertWorkstream(ctx, old.task.id, {
          first: { model: 'claude-sonnet-5-5', effort: 'medium' },
        }),
      );
      const released: string[] = [];
      bus.subscribe((event) => {
        if (event.type === 'claim.released') released.push(event.entityId);
      });
      // The rival takes `ui` after the tick read the claims and before the launch's write: the take-over
      // has released the old run's `api` by then and finds `ui` held by a run it may not take from.
      let taken = false;
      const kept = {
        ready: () => {
          if (!taken) {
            taken = true;
            claim(rival.workstream.id, old.project, 'ui');
          }
          return true;
        },
      };
      const s = scheduler(undefined, undefined, kept);

      expect(await s.tick()).toBe(0);
      expect(launched).toEqual([]);
      expect(getWorkstream(store.db, next.id).state).toBe('QUEUED');
      expect(held(old.workstream.id)).toEqual(['api']);
      expect(held(rival.workstream.id)).toEqual(['ui']);
      expect(held(next.id)).toEqual([]);
      expect(released).toEqual([]);

      state.write((ctx) => releaseClaims(ctx, rival.workstream.id));
      expect(await s.tick()).toBe(1);
      expect(launched.map((l) => l.id)).toEqual([next.id]);
      expect(held(next.id)).toEqual(['api', 'folder', 'ui']);
      expect(held(old.workstream.id)).toEqual([]);
    });

    it('launches a run parked on a claim holding it once it frees, and says once in the Inbox when the wait passes an hour', async () => {
      const a = queue({}, ['api']);
      const holder = add(a.project, ['ui']);
      claim(holder.workstream.id, a.project, 'ui');
      moveWorkstream(holder.workstream.id, 'STARTING');
      running.add(holder.workstream.id);
      state.write((ctx) => {
        parkOnClaim(ctx, { workstreamId: a.workstream.id, kind: 'area', name: 'ui' });
      });
      const posted = notices();
      const s = scheduler();

      expect(await s.tick()).toBe(0);
      expect(getWorkstream(store.db, a.workstream.id).state).toBe('QUEUED');
      clock.advance(61 * 60_000);
      await s.tick();
      await s.tick();
      expect(posted).toHaveLength(1);
      expect(posted[0]?.line).toContain('ui');

      state.write((ctx) => {
        for (const to of ['RUNNING', 'VERIFYING', 'DONE'] as const)
          transitionWorkstream(ctx, holder.workstream.id, { to, fence: null });
        releaseClaims(ctx, holder.workstream.id);
      });
      expect(await s.tick()).toBe(1);
      expect(held(a.workstream.id)).toEqual(['api', 'folder', 'ui']);
      expect(parkedClaims(store.db, a.workstream.id)).toEqual([]);
    });
  });

  it('waits for dependencies', async () => {
    const a = queue();
    add(a.project, ['ui'], [a.task.id]);
    await scheduler().tick();
    expect(launched.map((l) => l.id)).toEqual([a.workstream.id]);
  });

  it('asks whether saved work is back only of a run that could launch now, and launches it only on yes', async () => {
    const a = queue();
    // Waits for `a`: no put-back is started for a run that could not launch anyway.
    add(a.project, ['ui'], [a.task.id]);
    const asked: WorkstreamId[] = [];
    let back = false;
    const gate = {
      ready: (run: WorkstreamDto) => {
        asked.push(run.id);
        return back;
      },
    };

    expect(await scheduler(undefined, undefined, gate).tick()).toBe(0);
    expect(asked).toEqual([a.workstream.id]);
    expect(getWorkstream(store.db, a.workstream.id).state).toBe('QUEUED');

    back = true;
    expect(await scheduler(undefined, undefined, gate).tick()).toBe(1);
    expect(launched.map((l) => l.id)).toEqual([a.workstream.id]);
  });

  it('asks nothing of a run whose area another run holds, so no saved work goes into a checkout that lane writes', async () => {
    const a = queue();
    const holder = add(a.project, ['api']);
    state.write((ctx) => {
      const held = acquireClaims(ctx, {
        projectId: a.project.id,
        workstreamId: holder.workstream.id,
        requests: [{ kind: 'area', name: 'api' }],
        leaseExpiresAt: new Date(clock.now().getTime() + 60_000).toISOString(),
      });
      if (!held.ok) throw new Error('the holder did not claim api');
    });
    moveWorkstream(holder.workstream.id, 'STARTING');
    const asked: WorkstreamId[] = [];
    const gate = {
      ready: (run: WorkstreamDto) => {
        asked.push(run.id);
        return false;
      },
    };

    expect(await scheduler(undefined, undefined, gate).tick()).toBe(0);
    expect(asked).toEqual([]);
  });

  it('serializes workstreams that claim the same area', async () => {
    const a = queue();
    const b = add(a.project, ['api']);
    const s = scheduler();
    await s.tick();
    expect(launched.map((l) => l.id)).toEqual([a.workstream.id]);
    expect(getWorkstream(store.db, b.workstream.id).notice?.line).toBe(
      'Waits for t in Your Folder',
    );
    state.write((ctx) => {
      for (const to of ['RUNNING', 'VERIFYING', 'DONE'] as const)
        transitionWorkstream(ctx, a.workstream.id, { to, fence: null });
      releaseClaims(ctx, a.workstream.id);
    });
    await s.tick();
    expect(launched.map((l) => l.id)).toEqual([a.workstream.id, b.workstream.id]);
    expect(getWorkstream(store.db, b.workstream.id).notice).toBeNull();
  });

  it("skips a paused account's work", async () => {
    const a = queue();
    pause(a.project);
    expect(await scheduler().tick()).toBe(0);
  });

  it('ignores requestTick until it is started', async () => {
    queue();
    const s = scheduler();
    s.requestTick();
    await s.idle();
    expect(launched).toHaveLength(0);
    s.start();
    s.requestTick();
    await s.idle();
    expect(launched).toHaveLength(1);
    s.stop();
  });

  it('drops a requested tick when it is stopped before the tick runs', async () => {
    queue();
    const s = scheduler();
    s.start();
    s.requestTick();
    s.stop();
    await s.idle();
    expect(launched).toHaveLength(0);
  });

  it('leaves a queued workstream alone while its previous runner is still finishing', async () => {
    const a = queue();
    running.add(a.workstream.id);
    expect(await scheduler().tick()).toBe(0);
    expect(getWorkstreamRow(store.db, a.workstream.id)).toMatchObject({
      state: 'QUEUED',
      leaseOwner: null,
    });
    running.clear();
    expect(await scheduler().tick()).toBe(1);
  });

  it('says a dependent of cancelled work waits for ever until its card is raised, then waits on that card, changing no run or batch', async () => {
    const dep = queue();
    moveWorkstream(dep.workstream.id, 'CANCELLED');
    const waiting = add(dep.project, ['api'], [dep.task.id]);
    const waits = createQueueWaits({ state, clock });
    const s = scheduler(undefined, undefined, undefined, waits);
    const sweep = createStallSweep({
      state,
      inbox,
      waits,
      held: () => held,
      // No run here has a gate process, so the sweep never reads a gate log.
      dataDir: '/nonexistent',
      gateTimeoutFloorMs: 30 * 60_000,
      clock,
      logger: silentLogger,
      ...noRestarts,
    });
    const rows = () => ({
      runs: store.db.select().from(schema.workstreams).all(),
      batches: store.db.select().from(schema.batches).all(),
    });

    const endless = { kind: 'dependency', endless: true, line: 'for t, which was cancelled' };
    const openCards = () => listInbox(store.db, { states: ['OPEN'] });
    // A busy Mac and full lanes are passed over first, yet neither hides a wait that can't end.
    held = true;
    expect(await s.tick()).toBe(0);
    expect(waits.get(waiting.workstream.id)).toMatchObject(endless);
    held = false;
    const before = rows();
    // The run waits on a cancelled task: one card names it, and the run raises no Stuck card of its own.
    sweep.sweep();
    const card = openCards().filter((c) =>
      c.title.endsWith('waiting on a task that was cancelled'),
    );
    expect(card).toHaveLength(1);
    expect(openCards().filter((c) => /stuck|taking too long/.test(c.title))).toEqual([]);
    // With a card to answer the wait is no longer endless: the answer ends it.
    expect(await s.tick()).toBe(0);
    expect(waits.get(waiting.workstream.id)).toMatchObject({ kind: 'dependency', endless: false });
    expect(waits.get(waiting.workstream.id)?.line).toContain('its card in the Inbox');
    clock.advance(3 * 60 * 60_000);
    sweep.sweep();
    expect(openCards().filter((c) => /stuck|taking too long/.test(c.title))).toEqual([]);
    expect(openCards().filter((c) => c.id === card[0]?.id)).toHaveLength(1);
    expect(rows()).toEqual(before);

    moveWorkstream(waiting.workstream.id, 'CANCELLED');
    await s.tick();
    sweep.sweep();
    expect(openCards().filter((c) => c.id === card[0]?.id)).toEqual([]);
  });

  it('flags a started run Stuck only for silence after the hold that kept it waiting, and after the daemon start', async () => {
    const a = queue();
    // The rule set to ask keeps today's card; otherwise the run is restarted with none.
    state.write((ctx) => {
      setRuleAsking(ctx, a.project.id, DecisionRule.StuckRun, true);
    });
    const waits = createQueueWaits({ state, clock });
    await scheduler(undefined, undefined, undefined, waits).tick();
    const sweep = createStallSweep({
      state,
      inbox,
      waits,
      held: () => held,
      // No run here has a gate process, so the sweep never reads a gate log.
      dataDir: '/nonexistent',
      gateTimeoutFloorMs: 30 * 60_000,
      clock,
      logger: silentLogger,
      ...noRestarts,
    });
    const openStuck = () =>
      listInbox(store.db, { states: ['OPEN'] }).filter((c) =>
        /stuck|taking too long/.test(c.title),
      );
    // The run sat STARTING for hours while the load guard held, and its session launched just now.
    held = true;
    clock.advance(3 * 60 * 60_000);
    sweep.sweep();
    held = false;
    clock.advance(60_000);
    sweep.sweep();
    expect(openStuck()).toHaveLength(0);
    // With a lane and no activity, it is flagged as before.
    clock.advance(21 * 60_000);
    sweep.sweep();
    expect(openStuck()).toHaveLength(1);
  });

  it('leases with a fresh fence and renews the lease on the heartbeat', async () => {
    const a = queue();
    const s = scheduler();
    await s.tick();
    expect(launched[0]?.fence).toBe(1);
    expect(getWorkstream(store.db, a.workstream.id).state).toBe('STARTING');
    const before = getWorkstreamRow(store.db, a.workstream.id).leaseExpiresAt;
    s.start();
    clock.advance(20_000);
    s.stop();
    await s.idle();
    expect(getWorkstreamRow(store.db, a.workstream.id).leaseExpiresAt).not.toBe(before);
  });
});

// Workbench spec §5.2, §5.5, §12: a pass's task runs a turn when its rows say so (a builder
// message no turn took, a turn not ended), never from its next action alone. A pass runs in its own
// copy, so ordinary work in Your folder never waits for it.
describe('UI Workbench passes', () => {
  const PAGES = [
    { name: 'settings', globs: ['src/settings/**'], role: 'page' as const, route: '/settings' },
    { name: 'api', globs: ['api/**'] },
  ];

  /** An open pass, with one task on the settings page, claimed as the pass claims it. */
  function openPass(project: ReturnType<typeof seedProject>) {
    const task = state.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Settings: UI work',
        acceptanceCriteria: ['x'],
        areas: ['settings'],
      }),
    );
    return state.write((ctx) => {
      const { pass, batch } = insertPass(ctx, {
        id: mintId('Pass'),
        projectId: project.id,
        name: 'Polish',
        pageCap: 4,
        returnBranch: 'main',
        startSha: 'a'.repeat(40),
        copyId: null,
        copyState: 'gone',
        teardownCommand: null,
        teardownSha: null,
        branch: '10db/polish-abc123',
        baseBranch: 'main',
        repo: null,
        taskIds: [task.id],
      });
      const ws = insertWorkstream(ctx, task.id, {
        batchId: batch.id,
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
      const claimed = acquireClaims(ctx, {
        projectId: project.id,
        workstreamId: ws.id,
        requests: [{ kind: 'area', name: 'settings' }],
        leaseExpiresAt: clock.now().toISOString(),
      });
      if (!claimed.ok) throw new Error('the page was not claimed');
      return { pass, batch, task, workstream: ws };
    });
  }

  it('never launches an open pass task, and its page claim holds across a restart with no session', async () => {
    const project = seedProject(store, { areas: PAGES });
    const opened = openPass(project);
    expect(await scheduler().tick()).toBe(0);
    expect(getWorkstream(store.db, opened.workstream.id).state).toBe('QUEUED');

    await recoverOnStartup({
      state,
      inbox,
      git: createGit(),
      processes: systemProcesses,
      jobs: createDeliveryJobs(silentLogger),
      clock: clock,
      maxRecoveryAttempts: 3,
      logger: silentLogger,
      cleanShutdown: false,
    });
    const s = scheduler();
    s.start();
    clock.advance(20_000);
    s.stop();
    await s.idle();
    expect(launched).toEqual([]);
    expect(getWorkstream(store.db, opened.workstream.id)).toMatchObject({
      state: 'QUEUED',
      currentSessionId: null,
    });
    const [claim] = activeClaims(store.db, opened.workstream.id);
    expect(claim?.name).toBe('settings');
    // The heartbeat renews it, as it renews every live workstream's claims.
    expect(claim?.leaseExpiresAt).not.toBe(clock.now().toISOString());
    expect(Date.parse(claim?.leaseExpiresAt ?? '')).toBeGreaterThan(clock.now().getTime());
  });

  /** The builder writes to the page's task. */
  function write(task: { id: Parameters<typeof insertBuilderMessage>[1] }) {
    return state.write((ctx) => insertBuilderMessage(ctx, task.id, { body: 'Tidy it', files: [] }));
  }

  /** Your folder on the pass's branch, as the tick reads it. */
  function onPassBranch(
    opened: ReturnType<typeof openPass>,
    project: ReturnType<typeof seedProject>,
  ) {
    branchOf.set(project.repoPath, opened.batch.branch);
  }

  it('runs a page once the builder writes to it, and never before', async () => {
    const project = seedProject(store, { areas: PAGES });
    const opened = openPass(project);
    onPassBranch(opened, project);
    expect(await scheduler().tick()).toBe(0);
    write(opened.task);
    expect(await scheduler().tick()).toBe(1);
    expect(launched.map((l) => l.id)).toEqual([opened.workstream.id]);
    expect(countLanes(store.db).byPass.get(opened.pass.id)).toBe(1);
  });

  it('runs a turn a crash cut short again after each restart, though its message was taken', async () => {
    const project = seedProject(store, { areas: PAGES });
    const opened = openPass(project);
    onPassBranch(opened, project);
    const message = write(opened.task);
    for (const restart of [1, 2]) {
      launched = [];
      expect(await scheduler().tick()).toBe(1);
      const [lane] = launched;
      if (!lane) throw new Error('the page was not launched');
      state.write((ctx) => {
        transitionWorkstream(ctx, opened.workstream.id, { to: 'RUNNING', fence: lane.fence });
        if (restart === 1) {
          insertPassTurn(ctx, {
            taskId: opened.task.id,
            workstreamId: opened.workstream.id,
            sessionId: null,
            messageId: message.id,
          });
          markTaskMessagesDelivered(ctx, opened.task.id, [message.id]);
        }
      });
      await recoverOnStartup({
        state,
        inbox,
        git: createGit(),
        processes: systemProcesses,
        jobs: createDeliveryJobs(silentLogger),
        clock: clock,
        maxRecoveryAttempts: 3,
        logger: silentLogger,
        cleanShutdown: false,
      });
      expect(getWorkstreamRow(store.db, opened.workstream.id)).toMatchObject({
        state: 'QUEUED',
        nextAction: { kind: 'start' },
      });
    }
    launched = [];
    expect(await scheduler().tick()).toBe(1);
    expect(launched.map((l) => l.id)).toEqual([opened.workstream.id]);
  });

  it('holds a page the builder stopped until the builder writes to it again, then runs it', async () => {
    const project = seedProject(store, { areas: PAGES });
    const opened = openPass(project);
    onPassBranch(opened, project);
    const before = write(opened.task);
    // The builder stopped the turn before it took the message.
    state.write((ctx) => {
      const turn = insertPassTurn(ctx, {
        taskId: opened.task.id,
        workstreamId: opened.workstream.id,
        sessionId: null,
        messageId: before.id,
      });
      endPassTurn(ctx, turn.id, { ending: 'stopped', replyBody: null });
      settlePassTurn(ctx, turn.id);
    });
    expect(await scheduler().tick()).toBe(0);

    clock.advance(1_000);
    write(opened.task);
    expect(await scheduler().tick()).toBe(1);
    expect(launched.map((l) => l.id)).toEqual([opened.workstream.id]);
  });

  it.each([
    {
      name: 'a page being taken out',
      hold: (opened: ReturnType<typeof openPass>) => {
        state.write((ctx) => {
          insertTakeOut(ctx, { taskId: opened.task.id, passId: opened.pass.id, drops: [] });
          advanceTakeOut(ctx, { taskId: opened.task.id, passId: opened.pass.id }, { step: 3 });
        });
      },
    },
    {
      name: 'a page taken out of its pass, its run cancelled',
      hold: (opened: ReturnType<typeof openPass>) => {
        state.write((ctx) => {
          transitionWorkstream(ctx, opened.workstream.id, { to: 'CANCELLED', fence: null });
          releaseClaims(ctx, opened.workstream.id);
          leavePass(ctx, opened.task.id);
        });
      },
    },
    {
      name: 'a page whose folder was switched to another branch',
      hold: (_opened: ReturnType<typeof openPass>, project: ReturnType<typeof seedProject>) => {
        branchOf.set(project.repoPath, 'main');
      },
    },
    {
      name: 'a page of a pass being abandoned',
      hold: () => {
        store.db.update(schema.passes).set({ state: 'ABANDONING' }).run();
      },
    },
  ])('never runs $name, whatever the builder writes', async ({ hold }) => {
    const project = seedProject(store, { areas: PAGES });
    const opened = openPass(project);
    onPassBranch(opened, project);
    hold(opened, project);
    write(opened.task);
    expect(await scheduler().tick()).toBe(0);
    expect(launched).toEqual([]);
    // The pass's own card says where the folder is; the batch's wrong-branch card is not raised.
    expect(wrongBranch).toEqual([]);
  });

  it("raises the pass's folder card once while a page waits on Your folder, and withdraws it once the folder is back", async () => {
    const project = seedProject(store, { areas: PAGES });
    const opened = openPass(project);
    const folderCards = () =>
      listInbox(store.db, { states: ['OPEN'] }).filter((i) => i.detail?.['passCard'] === 'folder');
    // The builder switched Your folder to another branch and wrote to the page.
    branchOf.set(project.repoPath, 'main');
    write(opened.task);
    const s = scheduler();
    expect(await s.tick()).toBe(0);
    expect(await s.tick()).toBe(0);
    expect(folderCards().map((c) => c.body)).toEqual([
      expect.stringContaining("The project's folder is on main, not on the pass's branch"),
    ]);

    onPassBranch(opened, project);
    expect(await s.tick()).toBe(1);
    expect(folderCards()).toEqual([]);
    expect(launched.map((l) => l.id)).toEqual([opened.workstream.id]);
  });

  it("withdraws the pass's folder card once Your folder is back, though no page of it is queued", async () => {
    const project = seedProject(store, { areas: PAGES });
    const opened = openPass(project);
    const folderCards = () =>
      listInbox(store.db, { states: ['OPEN'] }).filter((i) => i.detail?.['passCard'] === 'folder');
    branchOf.set(project.repoPath, 'main');
    write(opened.task);
    const s = scheduler();
    await s.tick();
    expect(folderCards()).toHaveLength(1);
    // The page is no longer queued: it waits for the builder.
    state.write((ctx) => {
      for (const to of ['STARTING', 'RUNNING', 'WAITING_HUMAN'] as const)
        transitionWorkstream(ctx, opened.workstream.id, { to, fence: null });
    });

    onPassBranch(opened, project);
    await s.tick();
    expect(folderCards()).toEqual([]);
  });

  it('runs a page that waited at the open only once it holds its page', async () => {
    const project = seedProject(store, { areas: PAGES });
    // Another task held the settings page when the pass opened.
    const holder = add(project, ['settings']);
    state.write((ctx) =>
      acquireClaims(ctx, {
        projectId: project.id,
        workstreamId: holder.workstream.id,
        requests: [{ kind: 'area', name: 'settings' }],
        leaseExpiresAt: clock.now().toISOString(),
      }),
    );
    moveWorkstream(holder.workstream.id, 'STARTING');
    const task = state.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Settings: UI work',
        acceptanceCriteria: ['x'],
        areas: ['settings'],
      }),
    );
    const { batch, ws } = state.write((ctx) => {
      const opened = insertPass(ctx, {
        id: mintId('Pass'),
        projectId: project.id,
        name: 'Polish',
        pageCap: 4,
        returnBranch: 'main',
        startSha: 'a'.repeat(40),
        copyId: null,
        copyState: 'gone',
        teardownCommand: null,
        teardownSha: null,
        branch: '10db/polish-abc123',
        baseBranch: 'main',
        repo: null,
        taskIds: [task.id],
      });
      return {
        batch: opened.batch,
        ws: insertWorkstream(ctx, task.id, {
          batchId: opened.batch.id,
          first: { model: 'claude-sonnet-5-5', effort: 'medium' },
        }),
      };
    });
    branchOf.set(project.repoPath, batch.branch);
    write(task);
    expect(await scheduler().tick()).toBe(0);
    expect(activeClaims(store.db, ws.id)).toEqual([]);
    moveWorkstream(holder.workstream.id, 'CANCELLED');
    state.write((ctx) => releaseClaims(ctx, holder.workstream.id));
    expect(await scheduler().tick()).toBe(1);
    expect(launched.map((l) => l.id)).toEqual([ws.id]);
    expect(activeClaims(store.db, ws.id).map((c) => c.name)).toEqual(['settings']);
  });

  /** A pass of `pageCap` holding one page whose session is warm, Ready, and one queued page. */
  function warmAndWaiting(pageCap: number, warm = true) {
    const project = seedProject(store, {
      areas: [
        { name: 'settings', globs: ['src/settings/**'], role: 'page', route: '/settings' },
        { name: 'people', globs: ['src/people/**'], role: 'page', route: '/people' },
      ],
    });
    const task = (title: string, area: string) =>
      state.write((ctx) =>
        insertTask(ctx, project.id, { title, acceptanceCriteria: ['x'], areas: [area] }),
      );
    const ready = task('Settings: UI work', 'settings');
    const waiting = task('People: UI work', 'people');
    const opened = state.write((ctx) => {
      const { pass, batch } = insertPass(ctx, {
        id: mintId('Pass'),
        projectId: project.id,
        name: 'Polish',
        pageCap,
        returnBranch: 'main',
        startSha: 'a'.repeat(40),
        copyId: null,
        copyState: 'gone',
        teardownCommand: null,
        teardownSha: null,
        branch: '10db/polish-abc123',
        baseBranch: 'main',
        repo: null,
        taskIds: [ready.id, waiting.id],
      });
      const first = { model: 'claude-sonnet-5-5', effort: 'medium' } as const;
      const warmWs = insertWorkstream(ctx, ready.id, { batchId: batch.id, first });
      const queued = insertWorkstream(ctx, waiting.id, { batchId: batch.id, first });
      for (const to of ['STARTING', 'RUNNING', 'WAITING_HUMAN'] as const)
        transitionWorkstream(ctx, warmWs.id, { to, fence: null });
      const turn = insertPassTurn(ctx, {
        taskId: ready.id,
        workstreamId: warmWs.id,
        sessionId: null,
        messageId: null,
      });
      endPassTurn(ctx, turn.id, { ending: 'ready', replyBody: null });
      settlePassTurn(ctx, turn.id);
      const session = insertSession(ctx, {
        workstreamId: warmWs.id,
        provider: 'claude',
        model: 'claude-sonnet-5-5',
        effort: 'medium',
        mode: 'managed',
        mcpTokenHash: 'h',
        briefed: false,
        briefingBaselinePct: null,
      });
      patchWorkstream(ctx, warmWs.id, null, {
        currentSessionId: warm ? session.id : null,
        nextAction: { kind: 'pass_review', inboxId: mintId('InboxItem') },
      });
      insertBuilderMessage(ctx, waiting.id, { body: 'Tidy it', files: [] });
      return { pass, batch, warm: warmWs, queued };
    });
    if (warm) running.add(opened.warm.id);
    branchOf.set(project.repoPath, opened.batch.branch);
    return { ...opened, project };
  }

  it("closes the pass's longest-idle warm session for a page with no room, and launches it once freed", async () => {
    const opened = warmAndWaiting(1);
    expect(await scheduler().tick()).toBe(0);
    expect(closed).toEqual([opened.warm.id]);
    // The runner closed it: the lane is free on the next tick.
    running.delete(opened.warm.id);
    state.write((ctx) => {
      patchWorkstream(ctx, opened.warm.id, null, { currentSessionId: null });
    });
    expect(await scheduler().tick()).toBe(1);
    expect(launched.map((l) => l.id)).toEqual([opened.queued.id]);
  });

  it('closes no warm session at the daemon-wide cap for ordinary work of a project at its own lane limit', async () => {
    const opened = warmAndWaiting(4);
    moveWorkstream(opened.queued.id, 'CANCELLED');
    const busy = queue({ maxLanes: 1 });
    moveWorkstream(busy.workstream.id, 'STARTING');
    add(busy.project, ['api']);
    expect(await scheduler({ global: 2 }).tick()).toBe(0);
    expect(closed).toEqual([]);
  });

  it('says a page waits for a free session when no warm one can close, and drops it once it starts', async () => {
    const opened = warmAndWaiting(1);
    // The warm page is working again, so no session is idle.
    running.delete(opened.warm.id);
    expect(await scheduler({ global: 1 }).tick()).toBe(0);
    expect(closed).toEqual([]);
    expect(getWorkstream(store.db, opened.queued.id).notice?.line).toBe(
      'Waiting for a free session: 1 is working',
    );
    // Its session ends: the lane is free, and the page starts with no notice left.
    state.write((ctx) => {
      patchWorkstream(ctx, opened.warm.id, null, { currentSessionId: null });
    });
    expect(await scheduler({ global: 1 }).tick()).toBe(1);
    expect(getWorkstream(store.db, opened.queued.id).notice).toBeNull();
  });

  // Value: protects=a pass never holds Board work; fails_when=W9's wait comes back through placement or the
  // scheduler; why_new=claims; no_claim=claims across checkouts
  it('launches ordinary work in Your folder while a pass is open, with no wait notice', async () => {
    const project = seedProject(store, { areas: PAGES });
    openPass(project);
    const ordinary = add(project, ['api']);
    // A run an earlier version left waiting for the pass still carries its notice.
    state.write((ctx) =>
      setWorkstreamNotice(ctx, ordinary.workstream.id, {
        key: 'workbench-pass',
        tone: 'info',
        line: 'Waits for the UI Workbench pass to close',
        body: 'b',
      }),
    );
    expect(await scheduler().tick()).toBe(1);
    expect(launched.map((l) => l.id)).toEqual([ordinary.workstream.id]);
    expect(getWorkstream(store.db, ordinary.workstream.id).notice).toBeNull();
  });

  it('launches the new run of a task its abandoned pass no longer holds', async () => {
    const project = seedProject(store, { areas: PAGES });
    const opened = openPass(project);
    // As the pass's Abandon takes its task out: the run cancelled, its page released.
    moveWorkstream(opened.workstream.id, 'CANCELLED');
    state.write((ctx) => releaseClaims(ctx, opened.workstream.id));
    store.db.update(schema.passes).set({ state: 'ABANDONED' }).run();
    store.db.update(schema.batches).set({ state: 'ABANDONED' }).run();
    const again = state.write((ctx) =>
      insertWorkstream(ctx, opened.task.id, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      }),
    );
    expect(await scheduler().tick()).toBe(1);
    expect(launched.map((l) => l.id)).toEqual([again.id]);
  });

  it("starts a pass's copy setup at the daemon-wide cap, ahead of background work queued earlier", async () => {
    // The project's one lane and the Mac's one lane are both taken by its own background run.
    const project = seedProject(store, {
      delivery: 'pull_request',
      areas: [...PAGES, { name: 'jobs', globs: ['jobs/**'] }],
      maxLanes: 1,
    });
    const running = add(project, ['jobs']);
    moveWorkstream(running.workstream.id, 'STARTING');
    const background = add(project, ['jobs']);
    const { pass, batch } = openPass(project);
    // The setup runs in the pass's copy, on the pass's branch.
    const copy = tempDir('copy');
    onTestFinished(() => {
      copy.cleanup();
    });
    state.write((ctx) => patchBatch(ctx, batch.id, { worktreePath: copy.path }));
    branchOf.set(copy.path, '10db/polish-abc123');
    const setup = state.write((ctx) => {
      const task = insertCopySetupTask(ctx, project.id, pass.id, {
        title: 'Set up the copy',
        acceptanceCriteria: ['x'],
        areas: ['api'],
      });
      return insertWorkstream(ctx, task.id, {
        batchId: batch.id,
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
    });
    // The setup the builder waits on starts over both caps; the background run waits.
    expect(await scheduler({ global: 1 }).tick()).toBe(1);
    expect(launched.map((l) => l.id)).toEqual([setup.id]);
    expect(launched.map((l) => l.id)).not.toContain(background.workstream.id);
  });

  // Value: protects=an onboarding repair the builder waits on starting over the machine cap and its project's
  // lane limit; fails_when=the queue reads a repair as background work; why_new=scheduler admission, a review
  // finding that escaped to main; no_claim=the account's lane limit or a real repair session
  it('starts an onboarding repair at the daemon-wide cap, ahead of background work queued earlier', async () => {
    const project = seedProject(store, {
      delivery: 'pull_request',
      areas: [...PAGES, { name: 'jobs', globs: ['jobs/**'] }],
      maxLanes: 1,
    });
    const busy = add(project, ['jobs']);
    moveWorkstream(busy.workstream.id, 'STARTING');
    const background = add(project, ['jobs']);
    // The repair runs in a worktree of its own, on the onboarding branch.
    const copy = tempDir('repair');
    onTestFinished(() => {
      copy.cleanup();
    });
    branchOf.set(copy.path, '10db/work-out-app');
    const batchId = mintId('Batch');
    const repair = state.write((ctx) => {
      insertBatch(ctx, {
        id: batchId,
        projectId: project.id,
        title: 'Work out the app',
        baseBranch: 'main',
        autoMerge: false,
        worktreePath: copy.path,
      });
      transitionBatch(ctx, batchId, {
        to: 'OPEN',
        patch: { branch: '10db/work-out-app', baseSha: 'a'.repeat(40) },
      });
      const task = insertOnboardingTask(
        ctx,
        { title: 'Work out the app', acceptanceCriteria: ['x'], areas: ['api'] },
        project.id,
      );
      return insertWorkstream(ctx, task.id, {
        batchId,
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
    });
    expect(await scheduler({ global: 1 }).tick()).toBe(1);
    expect(launched.map((l) => l.id)).toEqual([repair.id]);
    expect(launched.map((l) => l.id)).not.toContain(background.workstream.id);
  });

  it("starts a pass's copy setup while the Mac is held for load alone, and keeps background work and every other hold", async () => {
    const project = seedProject(store, {
      delivery: 'pull_request',
      areas: [...PAGES, { name: 'jobs', globs: ['jobs/**'] }],
    });
    const background = add(project, ['jobs']);
    const { pass, batch } = openPass(project);
    const copy = tempDir('copy');
    onTestFinished(() => {
      copy.cleanup();
    });
    state.write((ctx) => patchBatch(ctx, batch.id, { worktreePath: copy.path }));
    branchOf.set(copy.path, '10db/polish-abc123');
    const setup = state.write((ctx) => {
      const task = insertCopySetupTask(ctx, project.id, pass.id, {
        title: 'Set up the copy',
        acceptanceCriteria: ['x'],
        areas: ['api'],
      });
      return insertWorkstream(ctx, task.id, {
        batchId: batch.id,
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
    });
    // A low disk, memory pressure or an update's drain hold the pass's setup too.
    held = true;
    expect(await scheduler({ global: 4 }).tick()).toBe(0);
    heldOnlyForLoad = true;
    expect(await scheduler({ global: 4 }).tick()).toBe(1);
    expect(launched.map((l) => l.id)).toEqual([setup.id]);
    expect(launched.map((l) => l.id)).not.toContain(background.workstream.id);
  });

  it("leaves a pass's lanes out of its project's lane limit", async () => {
    const project = seedProject(store, { delivery: 'pull_request', areas: PAGES, maxLanes: 1 });
    const opened = openPass(project);
    moveWorkstream(opened.workstream.id, 'STARTING');
    // Ordinary work in a separate copy, where a pass does not hold it.
    const dir = tempDir('worktree');
    try {
      const task = state.write((ctx) =>
        insertTask(ctx, project.id, { title: 'o', acceptanceCriteria: ['x'], areas: ['api'] }),
      );
      const batch = state.write((ctx) => {
        const b = insertBatch(ctx, {
          projectId: project.id,
          title: 'Ordinary',
          baseBranch: 'main',
          worktreePath: dir.path,
        });
        transitionBatch(ctx, b.id, { to: 'OPEN' });
        patchBatch(ctx, b.id, { branch: '10db/ordinary-0a1b2c3d', baseSha: 'a'.repeat(40) });
        return b;
      });
      branchOf.set(dir.path, '10db/ordinary-0a1b2c3d');
      const ordinary = state.write((ctx) =>
        insertWorkstream(ctx, task.id, {
          first: { model: 'claude-sonnet-5-5', effort: 'medium' },
          batchId: batch.id,
        }),
      );
      expect(await scheduler().tick()).toBe(1);
      expect(launched.map((l) => l.id)).toEqual([ordinary.id]);
    } finally {
      dir.cleanup();
    }
  });
});

// Sessions spec §7.3: a task's first start in Your folder waits for a chat's turn and for a chat waiting for the
// folder; a task already started goes on between its steps, and a task in a separate copy never waits.
describe('Your folder and chats', () => {
  function chat(title: string, projectId: ProjectId): ChatId {
    return state.write((ctx) => {
      const id = mintId('Chat');
      const conv = insertConversation(ctx, {
        projectId,
        owner: { kind: ConversationOwnerKind.Chat, id },
        profile: ConversationProfile.Explore,
        state: ConversationState.IdleCold,
      });
      return insertChat(ctx, { id, projectId, conversationId: conv.id, title, tabPosition: 0 });
    }).id;
  }

  it('holds a first start while a chat’s turn holds the folder, naming it, and launches after the release', async () => {
    const run = queue();
    const me = chat('Retry login', run.project.id);
    folderHold.takeTurn(run.project.id, me);
    expect(await scheduler().tick()).toBe(0);
    expect(getWorkstream(store.db, run.workstream.id).notice).toMatchObject({
      key: 'folder-hold',
      line: 'Waits for the chat \u2018Retry login\u2019 to finish with Your folder',
    });
    folderHold.releaseTurn(me);
    expect(await scheduler().tick()).toBe(1);
    expect(getWorkstream(store.db, run.workstream.id).notice).toBeNull();
  });

  // Value: protects=a task never starts in Your folder under a chat that took it a moment before the write;
  // fails_when=the write that moves the task to STARTING skips its own look at the chat holders;
  // why_new=every other row holds the folder before the tick, so the earlier check alone passes them;
  // no_claim=a take that lands after the write, which the hold's own rows cover.
  it('does not start a first start when a chat takes the folder after the earlier checks', async () => {
    const run = queue();
    const me = chat('Retry login', run.project.id);
    const takes = {
      ready: () => {
        folderHold.takeTurn(run.project.id, me);
        return true;
      },
    };
    expect(await scheduler({ global: 4 }, new Set(), takes).tick()).toBe(0);
    expect(getWorkstream(store.db, run.workstream.id).state).toBe('QUEUED');
    folderHold.releaseTurn(me);
    expect(await scheduler().tick()).toBe(1);
  });

  it('holds a first start for 10db’s own git work without a notice: it is over in moments', async () => {
    const run = queue();
    const reserved = folderHold.reserveGit(run.project.id, 'cutting a branch');
    expect(reserved.reserved).toBe(true);
    expect(await scheduler().tick()).toBe(0);
    expect(getWorkstream(store.db, run.workstream.id).notice).toBeNull();
    if (reserved.reserved) folderHold.releaseGit(reserved.token);
    expect(await scheduler().tick()).toBe(1);
  });

  it('holds a first start behind a chat that waits, and lets a task already started go on', async () => {
    const run = queue({
      areas: [
        { name: 'api', globs: ['api/**'] },
        { name: 'web', globs: ['web/**'] },
      ],
    });
    const started = add(run.project, ['web']);
    state.write((ctx) => {
      insertSession(ctx, {
        workstreamId: started.workstream.id,
        provider: 'claude',
        model: 'sonnet',
        effort: 'medium',
        mode: 'managed',
        mcpTokenHash: 'hash-started',
        accountId: run.project.accountId,
      });
    });
    const me = chat('Retry login', run.project.id);
    folderHold.wait(run.project.id, me, () => 'kept');
    expect(await scheduler().tick()).toBe(1);
    expect(launched.map((l) => l.id)).toEqual([started.workstream.id]);
    expect(getWorkstream(store.db, run.workstream.id).notice?.key).toBe('folder-hold');
  });

  it('does not hold a run in a separate copy', async () => {
    const dir = tempDir('worktree');
    try {
      const project = seedProject(store, {});
      const batch = state.write((ctx) => {
        const b = insertBatch(ctx, {
          projectId: project.id,
          title: 'Copy',
          baseBranch: 'main',
          worktreePath: dir.path,
        });
        return b;
      });
      const task = state.write((ctx) =>
        insertTask(ctx, project.id, { title: 'c', acceptanceCriteria: ['x'], areas: ['api'] }),
      );
      const ws = state.write((ctx) =>
        insertWorkstream(ctx, task.id, {
          batchId: batch.id,
          first: { model: 'claude-sonnet-5-5', effort: 'medium' },
        }),
      );
      folderHold.takeTurn(project.id, chat('Retry login', project.id));
      await scheduler().tick();
      expect(getWorkstream(store.db, ws.id).notice?.key).not.toBe('folder-hold');
    } finally {
      dir.cleanup();
    }
  });
});

describe('pull-request delivery', () => {
  const BRANCH = '10db/greetings-0a1b2c3d';
  /** A pull-request project whose one task is queued in a batch moved through `to` from CUTTING. */
  function inBatch(to: readonly BatchState[], baseSha: string | null = 'a'.repeat(40)) {
    const project = seedProject(store, { delivery: 'pull_request', prTitlePrefix: 'feat(app)' });
    const task = state.write((ctx) =>
      insertTask(ctx, project.id, { title: 't', acceptanceCriteria: ['x'], areas: ['api'] }),
    );
    const batch = state.write((ctx) => {
      const b = insertBatch(ctx, { projectId: project.id, title: 'Greetings', baseBranch: 'main' });
      for (const next of to) transitionBatch(ctx, b.id, { to: next });
      if (to.length > 0) patchBatch(ctx, b.id, { branch: BRANCH, ...(baseSha ? { baseSha } : {}) });
      return b;
    });
    const workstream = state.write((ctx) =>
      insertWorkstream(ctx, task.id, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
        batchId: batch.id,
      }),
    );
    return { project, batch, workstream };
  }

  it.each<{
    name: string;
    to: BatchState[];
    baseSha?: string | null;
    current: string | null;
    launched: boolean;
    warned: boolean;
  }>([
    {
      name: 'an open batch on its branch',
      to: ['OPEN'],
      current: BRANCH,
      launched: true,
      warned: false,
    },
    {
      name: 'an open batch on another branch',
      to: ['OPEN'],
      current: 'main',
      launched: false,
      warned: true,
    },
    {
      name: 'an open batch with no base',
      to: ['OPEN'],
      baseSha: null,
      current: BRANCH,
      launched: false,
      warned: false,
    },
    { name: 'a cutting batch', to: [], current: BRANCH, launched: false, warned: false },
    {
      name: 'a failed batch',
      to: ['OPEN', 'FAILED'],
      current: BRANCH,
      launched: false,
      warned: false,
    },
  ])('$name: launched $launched', async ({ to, baseSha, current, launched: expected, warned }) => {
    const q = inBatch(to, baseSha === undefined ? 'a'.repeat(40) : baseSha);
    branchOf.set(q.project.repoPath, current);
    await scheduler().tick();
    expect(launched.map((l) => l.id)).toEqual(expected ? [q.workstream.id] : []);
    expect(wrongBranch).toEqual(warned ? [{ batchId: q.batch.id, current }] : []);
  });

  it('restores a failed project with no queued run without blocking another project', async () => {
    const failed = inBatch(['OPEN']);
    state.write((ctx) => {
      transitionWorkstream(ctx, failed.workstream.id, { to: 'STARTING', fence: null });
      transitionWorkstream(ctx, failed.workstream.id, { to: 'FAILED', fence: null });
      transitionBatch(ctx, failed.batch.id, {
        to: 'FAILED',
        patch: { failure: 'wrong_branch' },
      });
    });
    const ready = queue();
    branchOf.set(failed.project.repoPath, BRANCH);

    const s = scheduler();
    expect(await s.tick()).toBe(1);
    expect(await s.tick()).toBe(0);

    expect(restoredBranch).toEqual([failed.batch.id]);
    expect(launched.map((run) => run.id)).toEqual([ready.workstream.id]);
    expect(branchReads).toContain(failed.project.repoPath);
  });

  it('says a held batch’s run waits for the merge, not for its batch or a lane', async () => {
    const project = seedProject(store, { delivery: 'pull_request', prTitlePrefix: 'feat(app)' });
    const waiting = state.write((ctx) => {
      const first = { model: 'claude-sonnet-5-5', effort: 'medium' } as const;
      const task = { acceptanceCriteria: ['x'], areas: ['api'] };
      const alpha = insertTask(ctx, project.id, { ...task, title: 'Alpha' });
      const shipped = insertBatch(ctx, {
        projectId: project.id,
        title: 'Alpha',
        baseBranch: 'main',
      });
      transitionBatch(ctx, shipped.id, { to: 'OPEN' });
      transitionBatch(ctx, shipped.id, { to: 'SHIPPING' });
      transitionBatch(ctx, shipped.id, {
        to: 'SHIPPED',
        patch: { prUrl: 'https://github.com/o/r/pull/1' },
      });
      const done = insertWorkstream(ctx, alpha.id, { batchId: shipped.id, first });
      ctx.tx
        .update(schema.workstreams)
        .set({ state: 'DONE' })
        .where(eq(schema.workstreams.id, done.id))
        .run();
      setTaskStatus(ctx, alpha.id, 'done');
      const beta = insertTask(ctx, project.id, { ...task, title: 'Beta', dependsOn: [alpha.id] });
      const held = insertBatch(ctx, { projectId: project.id, title: 'Beta', baseBranch: 'main' });
      holdForMerge(ctx, held.id);
      return insertWorkstream(ctx, beta.id, { batchId: held.id, first });
    });
    const waits = createQueueWaits({ state, clock });

    // No lane is free either: the merge is still what it says.
    await scheduler({ global: 0 }, undefined, undefined, waits).tick();

    expect(waits.get(waiting.id)).toMatchObject({
      kind: 'dependency',
      endless: false,
      line: 'for Alpha to merge',
    });
  });

  it('reports a wrong branch once while the batch stays open, and again after it left OPEN and reopened', async () => {
    const q = inBatch(['OPEN']);
    branchOf.set(q.project.repoPath, 'main');
    const s = scheduler();
    await s.tick();
    await s.tick();
    expect(wrongBranch).toHaveLength(1);
    state.write((ctx) => transitionBatch(ctx, q.batch.id, { to: 'FAILED' }));
    await s.tick();
    state.write((ctx) => transitionBatch(ctx, q.batch.id, { to: 'OPEN' }));
    await s.tick();
    expect(wrongBranch).toEqual([
      { batchId: q.batch.id, current: 'main' },
      { batchId: q.batch.id, current: 'main' },
    ]);
  });

  it('waits without a wrong-branch card while git refuses the checkout', async () => {
    const q = inBatch(['OPEN']);
    refusedRepos.add(q.project.repoPath);
    await scheduler().tick();
    expect(launched).toEqual([]);
    expect(wrongBranch).toEqual([]);
  });

  it('waits without a wrong-branch card for a batch in its own worktree', async () => {
    const q = inBatch(['OPEN']);
    state.write((ctx) => patchBatch(ctx, q.batch.id, { worktreePath: '/worktrees/greetings' }));
    branchOf.set(q.project.repoPath, 'main');
    await scheduler().tick();
    expect(launched).toEqual([]);
    expect(wrongBranch).toEqual([]);
  });

  it('never launches pull-request work that has no batch', async () => {
    const project = seedProject(store, { delivery: 'pull_request', prTitlePrefix: 'feat(app)' });
    add(project, ['api']);
    expect(await scheduler().tick()).toBe(0);
  });

  it("reads each pull-request project's branch once per tick, and never a local project's", async () => {
    const q = inBatch(['OPEN']);
    add(q.project, ['ui']);
    queue();
    branchOf.set(q.project.repoPath, BRANCH);
    await scheduler().tick();
    expect(branchReads).toEqual([q.project.repoPath]);
  });

  it('runs one tick at a time', async () => {
    const q = inBatch(['OPEN']);
    branchOf.set(q.project.repoPath, BRANCH);
    const s = scheduler();
    const [first, second] = await Promise.all([s.tick(), s.tick()]);
    expect([first, second]).toEqual([1, 0]);
  });

  describe('stopped while a tick reads the branches', () => {
    /** A tick that is inside `branchSnapshot`, held there until `open` is called. */
    async function tickInTheBranchRead() {
      const q = inBatch(['OPEN']);
      branchOf.set(q.project.repoPath, BRANCH);
      let open: () => void = () => undefined;
      branchGate = new Promise<void>((resolve) => {
        open = resolve;
      });
      const s = scheduler();
      s.start();
      s.requestTick();
      await waitFor(() => branchReads.length > 0);
      return { s, q, open };
    }

    it('launches nothing once stop() was called, however late the read answers', async () => {
      const { s, open } = await tickInTheBranchRead();
      s.stop();
      open();
      await s.idle();
      expect(launched).toEqual([]);
    });

    it('launches again after start(), as before', async () => {
      const { s, q, open } = await tickInTheBranchRead();
      s.stop();
      open();
      await s.idle();
      s.start();
      s.requestTick();
      await s.idle();
      expect(launched.map((l) => l.id)).toEqual([q.workstream.id]);
      s.stop();
    });

    it('starts no lane between the self-update’s last check and the quit', async () => {
      const { s, open } = await tickInTheBranchRead();
      const applied: string[] = [];
      let held = false;
      const update = createSelfUpdate({
        state,
        inbox,
        status: createStatusService({ clock, onChange: () => undefined }),
        clock,
        logger: silentLogger,
        runningCommit: 'a'.repeat(40),
        intervalMs: 60_000,
        repository: 'o/10db',
        automatic: () => true,
        cardProject: () => null,
        headOf: () => Promise.resolve('b'.repeat(40)),
        isAhead: () => Promise.resolve(true),
        commitSubjects: () => Promise.resolve([]),
        stage: () =>
          Promise.resolve({ ok: true, current: false, dir: '/stage', commit: 'b'.repeat(40) }),
        stopStage: () => Promise.resolve(),
        rollback: { read: () => null, clear: () => undefined },
        apply: (build) => {
          applied.push(build.commit);
          return Promise.resolve({ ok: true, ended: new Promise<void>(() => undefined) });
        },
        // The daemon's own wiring: the real count of lanes, and the real scheduler.
        midSession: () => countMidSession(store.db),
        copiesOnTheirWay: () => 0,
        shapeTurns: () => [],
        gates: () => [],
        waitsOn: () => '',
        waitLimitMs: () => 15 * 60_000,
        drain: { begin: () => undefined, end: () => undefined },
        pause: async () => {
          held = true;
          s.stop();
          await s.idle();
        },
        resume: () => {
          s.start();
          s.requestTick();
        },
        outcome: { read: () => null, clear: () => undefined },
      });
      const check = update.tick();
      // The scheduler's tick is in the branch read when the update holds new work back.
      await waitFor(() => held);
      open();
      expect(await check).toBe('applying');
      expect(applied).toEqual(['b'.repeat(40)]);
      expect(launched).toEqual([]);
      expect(countMidSession(store.db)).toBe(0);
    });
  });
});

describe('accounts', () => {
  const metered = (
    label: string,
    overrides: Partial<{ laneCap: number; monthlyCapUsd: number }> = {},
  ) => {
    const account = seedAccount(store, { kind: 'anthropic_api_key', label, ...overrides });
    state.write((ctx) => recordAccountSecret(ctx, account.id, 'sha256:0000000000000000'));
    return account;
  };

  it('leaves work on an unready account queued and asks the preparer once a tick', async () => {
    const sub = seedAccount(store, { kind: 'claude_subscription', label: 'Company A' });
    const waiting = queue({ accountId: sub.id });
    add(waiting.project, ['ui']);
    const keyed = seedAccount(store, { kind: 'anthropic_api_key', label: 'No secret yet' });
    queue({ accountId: keyed.id });
    expect(await scheduler().tick()).toBe(0);
    expect(prepared.map((p) => p.accountId)).toEqual([sub.id, keyed.id]);
    expect(getWorkstream(state.db, waiting.workstream.id).state).toBe('QUEUED');
  });

  it('asks for the model list once a tick for a ready account a session can start on, not for an unready one', async () => {
    const key = metered('Shared', { laneCap: 2 });
    const a = queue({ accountId: key.id, maxLanes: 3 });
    add(a.project, ['ui']);
    const b = queue({ accountId: key.id, maxLanes: 3 });
    add(b.project, ['ui']);
    const unready = seedAccount(store, { kind: 'anthropic_api_key', label: 'No secret yet' });
    queue({ accountId: unready.id });
    await scheduler().tick();
    expect(listed).toEqual([key.id]);
  });

  it('caps lanes per account across two projects', async () => {
    const key = metered('Shared', { laneCap: 2 });
    const a = queue({ accountId: key.id, maxLanes: 3 });
    add(a.project, ['ui']);
    const b = queue({ accountId: key.id, maxLanes: 3 });
    add(b.project, ['ui']);
    expect(await scheduler().tick()).toBe(2);
    expect(countLanes(state.db).byAccount.get(key.id)).toBe(2);
  });

  it("holds only the paused account's projects", async () => {
    const key = metered('Client key');
    const held = queue({ accountId: key.id });
    const free = queue();
    accounts.rateLimited(key.id, null, held.project.id);
    expect(await scheduler().tick()).toBe(1);
    expect(launched.map((l) => l.id)).toEqual([free.workstream.id]);
  });

  it('raises the usage-limit card once per pause for a project whose work queued during it', async () => {
    const key = metered('Client key');
    const idle = seedProject(store, { name: 'idle', accountId: key.id });
    // The limit hits while the project has no work: the pause raises no card for it.
    accounts.rateLimited(key.id, null, idle.id);
    const limitCards = () =>
      listInbox(state.db, { states: ['OPEN'] }).filter(
        (c) => c.projectId === idle.id && c.title.startsWith('Client key hit its usage limit'),
      );
    expect(limitCards()).toEqual([]);

    add(idle, ['api']);
    await scheduler().tick();
    expect(limitCards()).toHaveLength(1);
    expect(limitCards()[0]?.options.map((o) => o.label)).toEqual([
      'Continue on Claude plan · builder@example.com',
      'Later',
    ]);
    await scheduler().tick();
    expect(limitCards()).toHaveLength(1);

    const [card] = limitCards();
    if (!card) throw new Error('no usage-limit card');
    inbox.answer(card.id, { choice: 'Later' });
    await scheduler().tick();
    expect(limitCards()).toEqual([]);

    // The next pause is a new one: the waiting work raises the card again.
    pauses.resume(key.id);
    pauses.pause(
      key.id,
      { reason: 'usage_limit', until: new Date(clock.now().getTime() + 60_000) },
      { projectId: idle.id, card: null },
    );
    await scheduler().tick();
    expect(limitCards()).toHaveLength(1);
  });

  it('launches nothing on a metered account at its monthly cap, and launches under it', async () => {
    const key = metered('Capped', { monthlyCapUsd: 5 });
    const capped = queue({ accountId: key.id });
    seedSpend(store, capped.project, 5);
    expect(await scheduler().tick()).toBe(0);
    expect(accounts.isPaused(key.id)).toBe(true);
    expect(listInbox(state.db, { states: ['OPEN'] }).map((i) => i.title)).toEqual([
      'Capped reached its monthly cap. Raise it?',
    ]);
    const second = add(seedProject(store, { accountId: key.id }), ['api']);
    expect(await scheduler().tick()).toBe(0);
    expect(
      listInbox(state.db, { states: ['OPEN'] })
        .map((i) => i.projectId)
        .sort(),
    ).toEqual([capped.project.id, second.project.id].sort());
    const roomy = metered('Roomy', { monthlyCapUsd: 5 });
    const under = queue({ accountId: roomy.id });
    seedSpend(store, under.project, 4.99);
    expect(await scheduler().tick()).toBe(1);
  });
});

describe('worktree batches', () => {
  const BRANCH = '10db/greetings-0a1b2c3d';
  let dirs: TempDir[];
  beforeEach(() => {
    dirs = [];
  });
  afterEach(() => {
    for (const dir of dirs) dir.cleanup();
  });

  /** One OPEN worktree batch per entry, each with one QUEUED workstream claiming `claim`. */
  function worktrees(claims: string[], opts: { cutting?: boolean; noBase?: boolean } = {}) {
    const project = seedProject(store, {
      delivery: 'pull_request',
      prTitlePrefix: 'feat(app)',
      maxLanes: 3,
      hazards: [
        { name: 'docker', globs: ['docker/**'], commands: [] },
        { name: 'harness', globs: ['AGENTS.md'], commands: [], scope: 'copy' },
      ],
    });
    return claims.map((claim, i) => {
      const dir = tempDir('worktree');
      dirs.push(dir);
      const task = state.write((ctx) =>
        insertTask(ctx, project.id, {
          title: `t${String(i)}`,
          acceptanceCriteria: ['x'],
          areas: [claim],
        }),
      );
      const batch = state.write((ctx) => {
        const b = insertBatch(ctx, {
          projectId: project.id,
          title: `Batch ${String(i)}`,
          baseBranch: 'main',
          worktreePath: dir.path,
        });
        if (opts.cutting) return b;
        transitionBatch(ctx, b.id, { to: 'OPEN' });
        patchBatch(ctx, b.id, {
          branch: `${BRANCH}-${String(i)}`,
          ...(opts.noBase ? {} : { baseSha: 'a'.repeat(40) }),
        });
        return b;
      });
      branchOf.set(dir.path, `${BRANCH}-${String(i)}`);
      const workstream = state.write((ctx) =>
        insertWorkstream(ctx, task.id, {
          first: { model: 'claude-sonnet-5-5', effort: 'medium' },
          batchId: batch.id,
        }),
      );
      return { project, batch, workstream, path: dir.path };
    });
  }
  function worktree(claim: string, opts: { cutting?: boolean; noBase?: boolean } = {}) {
    const [only] = worktrees([claim], opts);
    if (!only) throw new Error('no worktree batch');
    return only;
  }
  const activeClaims = (name: string) =>
    store.db
      .select()
      .from(schema.claims)
      .all()
      .filter((c) => c.name === name && c.releasedAt === null);

  it("launches three batches' work in one tick with the same area claimed", async () => {
    worktrees(['ui', 'ui', 'ui']);
    expect(await scheduler({ global: 4 }).tick()).toBe(3);
    const held = activeClaims('ui');
    expect(held).toHaveLength(3);
    expect(new Set(held.map((c) => c.scope)).size).toBe(3);
  });

  it('a hazard still serializes them', async () => {
    worktrees(['docker', 'docker', 'docker']);
    expect(await scheduler({ global: 4 }).tick()).toBe(1);
  });

  it("launches three batches' work in one tick with a per-copy hazard claimed", async () => {
    worktrees(['harness', 'harness', 'harness']);
    expect(await scheduler({ global: 4 }).tick()).toBe(3);
    const held = activeClaims('harness');
    expect(held).toHaveLength(3);
    expect(new Set(held.map((c) => c.scope)).size).toBe(3);
  });

  it('waits with one folded card while a worktree is missing', async () => {
    const q = worktree('ui');
    rmSync(q.path, { recursive: true });
    const s = scheduler();
    await s.tick();
    await s.tick();
    expect(missing).toEqual([{ batchId: q.batch.id, path: q.path }]);
    expect(launched).toEqual([]);
    expect(branchReads).toEqual([]);
  });

  it('reports a missing worktree again after the batch left OPEN and reopened', async () => {
    const q = worktree('ui');
    rmSync(q.path, { recursive: true });
    const s = scheduler();
    await s.tick();
    state.write((ctx) => transitionBatch(ctx, q.batch.id, { to: 'FAILED' }));
    await s.tick();
    state.write((ctx) => transitionBatch(ctx, q.batch.id, { to: 'OPEN' }));
    await s.tick();
    expect(missing).toHaveLength(2);
  });

  it('waits without a card while a worktree is unpinned', async () => {
    const q = worktree('ui');
    refusedRepos.add(q.path);
    await scheduler().tick();
    expect(launched).toEqual([]);
    expect(missing).toEqual([]);
    expect(wrongBranch).toEqual([]);
  });

  it('waits on another branch and names the worktree', async () => {
    const q = worktree('ui');
    branchOf.set(q.path, 'main');
    await scheduler().tick();
    expect(launched).toEqual([]);
    expect(wrongBranch).toEqual([{ batchId: q.batch.id, current: 'main' }]);
    expect(wrongBranchAt).toEqual([q.path]);
  });

  it('reads nothing for an open batch with no base', async () => {
    worktree('ui', { noBase: true });
    await scheduler().tick();
    expect(branchReads).toEqual([]);
    expect(launched).toEqual([]);
    expect(missing).toEqual([]);
  });

  it('reads nothing for a cutting batch', async () => {
    worktree('ui', { cutting: true });
    await scheduler().tick();
    expect(branchReads).toEqual([]);
    expect(launched).toEqual([]);
    expect(missing).toEqual([]);
  });
});

describe('shared and separate-copy work in one project', () => {
  const BRANCH = '10db/greetings-0a1b2c3d';
  let dirs: TempDir[];
  beforeEach(() => {
    dirs = [];
  });
  afterEach(() => {
    for (const dir of dirs) dir.cleanup();
  });

  const seed = () =>
    seedProject(store, { delivery: 'pull_request', prTitlePrefix: 'feat(app)', maxLanes: 3 });

  /** An OPEN batch, in the project's own checkout or in a copy, with one QUEUED task claiming `area`. */
  function openBatch(project: ReturnType<typeof seed>, where: 'shared' | 'copy') {
    const dir = where === 'copy' ? tempDir('worktree') : null;
    if (dir) dirs.push(dir);
    const batch = state.write((ctx) => {
      const b = insertBatch(ctx, {
        projectId: project.id,
        title: where,
        baseBranch: 'main',
        ...(dir ? { worktreePath: dir.path } : {}),
      });
      transitionBatch(ctx, b.id, { to: 'OPEN' });
      patchBatch(ctx, b.id, { branch: BRANCH, baseSha: 'a'.repeat(40) });
      return b;
    });
    branchOf.set(dir?.path ?? project.repoPath, BRANCH);
    return batch;
  }
  function queued(project: ReturnType<typeof seed>, batchId: BatchId, area: string, copy = false) {
    const task = state.write((ctx) =>
      insertTask(ctx, project.id, {
        title: area,
        acceptanceCriteria: ['x'],
        areas: [area],
        workspaceMode: copy ? 'worktree' : 'shared',
      }),
    );
    return state.write((ctx) =>
      insertWorkstream(ctx, task.id, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
        batchId,
      }),
    );
  }

  it('launches a shared task and a copy task on the same area in one tick', async () => {
    const project = seed();
    const shared = queued(project, openBatch(project, 'shared').id, 'ui');
    const copy = queued(project, openBatch(project, 'copy').id, 'ui', true);
    expect(await scheduler({ global: 4 }).tick()).toBe(2);
    expect(launched.map((l) => l.id).sort()).toEqual([shared.id, copy.id].sort());
  });

  // Value: protects=one task's work is in the project's folder at a time, so a folder gate reads one task; fails_when=a second folder task launches beside the first, or waits on the shared area instead of the folder, or a copy task waits for the folder; why_new=scheduler claims (core); no_claim=the park of a waiting occupant or the wording on screen.
  it('serializes shared tasks on the folder claim, whatever their areas, and lets a copy run beside', async () => {
    const project = seed();
    const batch = openBatch(project, 'shared');
    const first = queued(project, batch.id, 'ui');
    const second = queued(project, batch.id, 'ui');
    const copy = queued(project, openBatch(project, 'copy').id, 'ui', true);
    expect(await scheduler({ global: 4 }).tick()).toBe(2);
    expect(launched.map((l) => l.id).sort()).toEqual([first.id, copy.id].sort());
    expect(getWorkstream(store.db, second.id).notice?.line).toBe('Waits for ui in Your Folder');
    state.write((ctx) => {
      for (const to of ['RUNNING', 'VERIFYING', 'DONE'] as const)
        transitionWorkstream(ctx, first.id, { to, fence: null });
      releaseClaims(ctx, first.id);
    });
    expect(await scheduler({ global: 4 }).tick()).toBe(1);
    expect(launched.map((l) => l.id)).toContain(second.id);
  });
});
