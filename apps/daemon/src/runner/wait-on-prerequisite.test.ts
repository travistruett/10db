import {
  BatchState,
  briefOf,
  InboxState,
  isBuilderCard,
  McpToolName,
  McpToolOutputs,
  TaskStatus,
  WorkstreamFailure,
  WorkstreamState,
} from '@10db/contracts';
import {
  activeClaims,
  addPrerequisite,
  dropDependency,
  findOpenByFoldKey,
  getInboxItem,
  getTask,
  getWorkstream,
  insertBatch,
  insertTask,
  listInbox,
  listSessions,
  listToolOpResults,
  patchWorkstream,
  schema,
  setTaskStatus,
  transitionWorkstream,
  updateInboxItem,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestEngine, type TestEngine } from '../../test/engine';
import { batchCardFields, type BaseUpdate } from '../delivery';
import { createFolderHold } from '../folder-hold';
import { flagFailedRun } from '../inbox';
import { silentLogger } from '../log';
import { createQueueWaits, createScheduler } from '../scheduler';
import { createStallSweep } from '../stalls';
import { handoffArgs, waitFor, waitForAsync } from '../../test/fixtures';
import type { FakeScriptBook } from '../sessions';

// A run that calls wait_on_prerequisite stops starting sessions, whichever way its session ends, and
// starts again once the prerequisite is done: it neither verifies nor asks about criteria it never tried.

let engine: TestEngine | undefined;
afterEach(async () => {
  await engine?.close();
  engine = undefined;
});

const turn = { do: 'turn_complete' as const };
const write = (path: string) => ({
  do: 'tool' as const,
  toolName: 'Write',
  input: { file_path: path, content: 'x' },
});
const commit = (opId: string, paths: string[]) => ({
  do: 'mcp' as const,
  tool: 'commit',
  args: { opId, paths, message: `Commit ${opId}` },
});
const waitOn = (taskId: string) => ({
  do: 'mcp' as const,
  tool: 'wait_on_prerequisite',
  args: { opId: 'op-wait-01', taskId, why: 'The deal history is not attributed yet' },
});
const handOff = (opId: string) => ({
  do: 'mcp' as const,
  tool: 'write_handoff',
  args: handoffArgs(opId, 'Use the attributed history once it exists'),
});

describe('a run waiting on a prerequisite', () => {
  it.each([
    ['hands off', true],
    ['ends its turn', false],
  ])(
    'starts no session while it waits, and carries on once the prerequisite lands (%s)',
    async (_how, handsOff) => {
      const script: FakeScriptBook['Alpha'] = [];
      engine = await createTestEngine({ Alpha: script });
      const { task, workstream } = engine.addTask('Alpha');
      const prerequisite = engine.state.write((ctx) =>
        insertTask(ctx, task.projectId, {
          title: 'Attribute the deal history',
          acceptanceCriteria: ['x'],
          areas: ['api'],
        }),
      );
      script.push(
        [
          write('src/api/a.txt'),
          commit('op-wait-c1', ['src/api/a.txt']),
          waitOn(prerequisite.id),
          ...(handsOff ? [handOff('op-wait-h1')] : []),
          turn,
        ],
        [write('src/api/b.txt'), commit('op-wait-c2', ['src/api/b.txt']), turn],
      );
      const { db } = engine.store;

      engine.launch(workstream.id);
      await engine.runner.idle();

      expect(getWorkstream(db, workstream.id).state).toBe(WorkstreamState.Queued);
      expect(listSessions(db, workstream.id)).toHaveLength(1);
      expect(getTask(db, task.id).dependsOn).toEqual([prerequisite.id]);
      // Nothing was checked against the criteria the run never attempted.
      expect(listInbox(db, {}).filter((item) => item.kind === 'acceptance')).toEqual([]);
      // One card says what it waits on, and no run is parked behind it.
      const foldKey = `waits-on:${task.id}:${prerequisite.id}`;
      const card = findOpenByFoldKey(db, task.projectId, foldKey);
      expect(card?.title).toContain(prerequisite.title);
      expect(card?.targets).toEqual([]);

      engine.state.write((ctx) => {
        setTaskStatus(ctx, prerequisite.id, TaskStatus.Done);
      });
      engine.launch(workstream.id);
      await engine.runner.idle();

      expect(findOpenByFoldKey(db, task.projectId, foldKey)).toBeUndefined();

      expect(getWorkstream(db, workstream.id).state).toBe(WorkstreamState.Done);
      expect(listSessions(db, workstream.id)).toHaveLength(2);
    },
  );

  // The base comes in only through `atLaunch`, so a wait that ends before the session does must still
  // reach it, and a base it can't bring in must stop the run, a Retry of it included.
  it('starts again on the base when the prerequisite lands before the turn ends, and stops without a session while the base is held out', async () => {
    const script: FakeScriptBook['Alpha'] = [];
    const launches: unknown[] = [];
    const heldOut: BaseUpdate = {
      kind: 'not_merged',
      note: 'in the way',
      held: { reason: 'uncommitted', paths: ['README.md'] },
    };
    engine = await createTestEngine(
      { Alpha: script },
      {},
      {
        baseUpdates: {
          beforeGate: () => Promise.resolve({ kind: 'up_to_date', note: null }),
          gate: (_batchId, _signal, run) => run(),
          holdsBase: () => Promise.resolve(true),
          atLaunch: (_batchId, _signal, launch) => {
            launches.push(launch);
            return Promise.resolve(
              launch?.afterPrerequisite ? heldOut : { kind: 'up_to_date', note: null },
            );
          },
        },
      },
    );
    const { db } = engine.store;
    const { projectId } = engine.addTask('Other').task;
    const batch = engine.state.write((ctx) =>
      insertBatch(ctx, { projectId, title: 'Greetings', baseBranch: 'main' }),
    );
    const { workstream } = engine.addTask('Alpha', ['api'], [], undefined, batch.id);
    const prerequisite = engine.state.write((ctx) =>
      insertTask(ctx, projectId, {
        title: 'Attribute the deal history',
        acceptanceCriteria: ['x'],
        areas: ['ui'],
      }),
    );
    script.push([waitOn(prerequisite.id), { do: 'await_signal', name: 'landed' }, turn], [turn]);

    engine.launch(workstream.id);
    await waitFor(() => getTask(db, getWorkstream(db, workstream.id).taskId).dependsOn.length > 0);
    engine.state.write((ctx) => {
      setTaskStatus(ctx, prerequisite.id, TaskStatus.Done);
    });
    engine.adapter.signal('landed');
    await engine.runner.idle();
    expect(getWorkstream(db, workstream.id).state).toBe(WorkstreamState.Queued);

    engine.launch(workstream.id);
    await engine.runner.idle();
    const failed = {
      state: WorkstreamState.Failed,
      failureKind: WorkstreamFailure.BaseNotMerged,
    };
    expect(getWorkstream(db, workstream.id)).toMatchObject(failed);
    expect(getWorkstream(db, workstream.id).failureReason).toContain('README.md');

    // Retry takes only an open batch; this one was never cut.
    db.update(schema.batches).set({ state: BatchState.Open }).run();
    engine.retry(workstream.id);
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(getWorkstream(db, workstream.id)).toMatchObject(failed);
    expect(listSessions(db, workstream.id)).toHaveLength(1);
    expect(launches.slice(1)).toEqual([
      { afterPrerequisite: true, inSession: false },
      { afterPrerequisite: true, inSession: false },
    ]);
  });

  it('waits on a landed prerequisite whose work the checkout lacks, and never says to carry on', async () => {
    const script: FakeScriptBook['Alpha'] = [];
    engine = await createTestEngine(
      { Alpha: script },
      {},
      {
        baseUpdates: {
          beforeGate: () => Promise.resolve({ kind: 'up_to_date', note: null }),
          gate: (_batchId, _signal, run) => run(),
          holdsBase: () => Promise.resolve(false),
          atLaunch: () => Promise.resolve({ kind: 'up_to_date', note: null }),
        },
      },
    );
    const { db } = engine.store;
    const { projectId } = engine.addTask('Other').task;
    const batch = engine.state.write((ctx) =>
      insertBatch(ctx, { projectId, title: 'Greetings', baseBranch: 'main' }),
    );
    const { workstream } = engine.addTask('Alpha', ['api'], [], undefined, batch.id);
    const prerequisite = engine.state.write((ctx) => {
      const task = insertTask(ctx, projectId, {
        title: 'Attribute the deal history',
        acceptanceCriteria: ['x'],
        areas: ['ui'],
      });
      setTaskStatus(ctx, task.id, TaskStatus.Done);
      return task;
    });
    script.push([waitOn(prerequisite.id), turn], [turn]);

    engine.launch(workstream.id);
    await engine.runner.idle();

    const [answer] = listToolOpResults(db, workstream.id, McpToolName.WaitOnPrerequisite).map(
      (result) => McpToolOutputs.wait_on_prerequisite.parse(result),
    );
    expect(answer?.waiting).toBe(true);
    expect(answer?.message).not.toContain('Carry on');
    expect(getWorkstream(db, workstream.id).state).toBe(WorkstreamState.Queued);
  });

  it('lets a prerequisite on the same area run, then starts again after it', async () => {
    const script: FakeScriptBook['Alpha'] = [];
    const prerequisiteScript: FakeScriptBook['Alpha'] = [];
    engine = await createTestEngine({ Alpha: script, Prerequisite: prerequisiteScript });
    const { task, workstream } = engine.addTask('Alpha', ['api']);
    const prerequisite = engine.addTask('Prerequisite', ['api']);
    script.push(
      [
        write('src/api/a.txt'),
        commit('op-wait-c1', ['src/api/a.txt']),
        waitOn(prerequisite.task.id),
        turn,
      ],
      [write('src/api/b.txt'), commit('op-wait-c2', ['src/api/b.txt']), turn],
    );
    prerequisiteScript.push([
      write('src/api/p.txt'),
      commit('op-wait-p1', ['src/api/p.txt']),
      turn,
    ]);
    const { db } = engine.store;

    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(getWorkstream(db, workstream.id).state).toBe(WorkstreamState.Queued);

    // The waiting run keeps its claims until its park has put its files on its lane; only then can
    // the prerequisite on its area start.
    await waitForAsync(() =>
      Promise.resolve(activeClaims(db, workstream.id).length === 0 || undefined),
    );
    engine.launch(prerequisite.workstream.id);
    await engine.runner.idle();
    expect(getWorkstream(db, prerequisite.workstream.id).state).toBe(WorkstreamState.Done);
    expect(getTask(db, prerequisite.task.id).status).toBe(TaskStatus.Done);

    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(getWorkstream(db, workstream.id).state).toBe(WorkstreamState.Done);
    expect(getTask(db, task.id).dependsOn).toEqual([prerequisite.task.id]);
  });

  it('waits on the owner of a lane branch it names, and on a failed owner raises no card of its own', async () => {
    const waiter: FakeScriptBook['Alpha'] = [];
    const doomedWaiter: FakeScriptBook['Alpha'] = [];
    engine = await createTestEngine({
      Waiter: waiter,
      DoomedWaiter: doomedWaiter,
      Owner: [],
      Dead: [],
    });
    const { db } = engine.store;
    const laneBranchOf = (id: string) => `10db/lane/${id.slice(-8)}`;
    const owner = engine.addTask('Owner');
    const dead = engine.addTask('Dead');
    engine.state.write((ctx) => {
      patchWorkstream(ctx, owner.workstream.id, null, {
        laneBranch: laneBranchOf(owner.workstream.id),
      });
      patchWorkstream(ctx, dead.workstream.id, null, {
        laneBranch: laneBranchOf(dead.workstream.id),
      });
      transitionWorkstream(ctx, dead.workstream.id, { to: WorkstreamState.Starting, fence: null });
      transitionWorkstream(ctx, dead.workstream.id, { to: WorkstreamState.Running, fence: null });
      transitionWorkstream(ctx, dead.workstream.id, { to: WorkstreamState.Failed, fence: null });
      flagFailedRun(ctx, dead.workstream, { body: 'Its gate failed' });
    });
    const waitOnBranch = (branch: string) => ({
      do: 'mcp' as const,
      tool: 'wait_on_prerequisite',
      args: { opId: 'op-wait-branch', branch, why: 'The readers are committed on that lane' },
    });
    waiter.push([waitOnBranch(laneBranchOf(owner.workstream.id)), turn]);
    doomedWaiter.push(
      [waitOnBranch(laneBranchOf(dead.workstream.id)), handOff('op-wait-dead-h1'), turn],
      [turn],
    );
    const first = engine.addTask('Waiter');
    const second = engine.addTask('DoomedWaiter', ['ui']);

    engine.launch(first.workstream.id);
    await engine.runner.idle();
    expect(getTask(db, first.task.id).dependsOn).toEqual([owner.task.id]);
    expect(
      findOpenByFoldKey(db, first.task.projectId, `waits-on:${first.task.id}:${owner.task.id}`),
    ).toBeDefined();

    // A failed owner stays the prerequisite: the waiter starts no further session and raises no card
    // beside the owner's own failure card, and once the builder gets the owner landed it carries on.
    engine.launch(second.workstream.id);
    await engine.runner.idle();
    expect(getTask(db, second.task.id).dependsOn).toEqual([dead.task.id]);
    expect(getWorkstream(db, second.workstream.id).state).toBe(WorkstreamState.Queued);
    expect(listSessions(db, second.workstream.id)).toHaveLength(1);
    const ofWaiter = listInbox(db, {}).filter(
      (item) =>
        item.title.includes(second.task.title) ||
        item.targets.some((t) => t.workstreamId === second.workstream.id),
    );
    expect(ofWaiter.map((item) => item.title)).toEqual([]);

    engine.state.write((ctx) => {
      setTaskStatus(ctx, dead.task.id, TaskStatus.Done);
    });
    engine.launch(second.workstream.id);
    await engine.runner.idle();
    expect(getWorkstream(db, second.workstream.id).state).toBe(WorkstreamState.Done);
  });

  it('goes on without a failed prerequisite once the builder drops the dependency', async () => {
    const waiter: FakeScriptBook['Alpha'] = [];
    engine = await createTestEngine({ Waiter: waiter, Dead: [] });
    const { db } = engine.store;
    const dead = engine.addTask('Dead');
    engine.state.write((ctx) => {
      transitionWorkstream(ctx, dead.workstream.id, { to: WorkstreamState.Starting, fence: null });
      transitionWorkstream(ctx, dead.workstream.id, { to: WorkstreamState.Running, fence: null });
      transitionWorkstream(ctx, dead.workstream.id, { to: WorkstreamState.Failed, fence: null });
      flagFailedRun(ctx, dead.workstream, { body: 'Its gate failed' });
    });
    waiter.push([write('src/api/a.txt'), commit('op-drop-c1', ['src/api/a.txt']), turn]);
    const dependent = engine.addTask('Waiter', ['ui'], [dead.task.id]);
    const sweep = createStallSweep({
      state: engine.state,
      inbox: engine.inbox,
      waits: { get: () => undefined },
      held: () => false,
      dataDir: engine.dataDir,
      gateTimeoutFloorMs: 60_000,
      clock: engine.clock,
      logger: silentLogger,
      restart: () => Promise.reject(new Error('no restart')),
      isRestarting: () => false,
      isRunning: () => false,
      maxRecoveryAttempts: 3,
    });
    const failureCard = () => {
      const open = findOpenByFoldKey(db, dead.task.projectId, `failed:${dead.task.id}`);
      if (open === undefined) throw new Error('the failure card is not open');
      return open;
    };
    // With no answer of its own the failure is a status, out of the builder's Inbox, until a task waits on it.
    expect(isBuilderCard(failureCard())).toBe(false);

    sweep.sweep();
    const card = failureCard();
    expect(card.body).toContain(dependent.task.title);
    expect(card.options.map((o) => o.label)).toContain('Drop Dependency');
    expect(isBuilderCard(card)).toBe(true);

    engine.inbox.answer(card.id, { choice: 'Drop Dependency' });
    expect(getTask(db, dependent.task.id).dependsOn).toEqual([]);
    expect(getInboxItem(db, card.id).state).not.toBe(InboxState.Open);
    expect(getTask(db, dead.task.id).status).toBe(TaskStatus.Open);

    engine.launch(dependent.workstream.id);
    await engine.runner.idle();
    expect(getWorkstream(db, dependent.workstream.id).state).toBe(WorkstreamState.Done);
  });

  // Value: protects=one decision for a failed batch member others wait on; fails_when=Later closes its card
  // and the next sweep asks again on an ended-prerequisite card; why_new=escaped bug; no_claim=the desktop
  // notification itself, which follows each newly opened card.
  it('keeps one card for a failed batch member another waits on, and takes no Later for it, stale or not', async () => {
    engine = await createTestEngine({ Dead: [], Waiter: [] });
    const { state, inbox, clock, bus } = engine;
    const { db } = engine.store;
    const projectId = engine.project.id;
    const batch = state.write((ctx) =>
      insertBatch(ctx, { projectId, title: 'Greetings', baseBranch: 'main' }),
    );
    const dead = engine.addTask('Dead', ['api'], [], undefined, batch.id);
    state.write((ctx) => {
      const id = dead.workstream.id;
      transitionWorkstream(ctx, id, { to: WorkstreamState.Starting, fence: null });
      transitionWorkstream(ctx, id, { to: WorkstreamState.Running, fence: null });
      transitionWorkstream(ctx, id, { to: WorkstreamState.Failed, fence: null });
      flagFailedRun(ctx, getWorkstream(ctx.tx, id), {
        body: 'Its gate failed',
        ...batchCardFields({ id, batchId: batch.id }),
      });
    });
    const failureCard = () => findOpenByFoldKey(db, projectId, `failed:${dead.task.id}`);
    const offered = () => failureCard()?.options.map((o) => o.label);
    // The card as a screen loads it while nothing waits.
    const card = failureCard();
    if (card === undefined) throw new Error('the failure card is not open');
    const ships = ['Retry', 'Ship anyway', 'Ship without it'];
    expect(offered()).toEqual([...ships, 'Later']);

    const waiter = engine.addTask('Waiter', ['ui'], [dead.task.id], undefined, batch.id);
    const waits = createQueueWaits({ state, clock });
    const scheduler = createScheduler({
      state,
      waits,
      folderHold: createFolderHold({ state, bus }),
      keptWork: engine.keptWork,
      runner: engine.runner,
      accounts: { ...engine.accounts, prepare: () => undefined },
      clock,
      instanceId: 'test-daemon',
      caps: { global: 4 },
      leaseMs: 60_000,
      tickMs: 2_000,
      logger: silentLogger,
      branches: { currentBranch: () => Promise.resolve(null) },
      onWrongBranch: () => undefined,
      onWorktreeMissing: () => undefined,
    });
    const newSweep = () =>
      createStallSweep({
        state,
        inbox,
        waits,
        held: () => false,
        dataDir: '/nonexistent',
        gateTimeoutFloorMs: 60_000,
        clock,
        logger: silentLogger,
        restart: () => Promise.reject(new Error('no restart')),
        isRestarting: () => false,
        isRunning: () => false,
        maxRecoveryAttempts: 3,
      });
    let sweep = newSweep();
    const look = async (): Promise<void> => {
      await scheduler.tick();
      sweep.sweep();
    };
    // Every card ever raised: each new one is a notification.
    const raised = () => listInbox(db, {}).map((item) => item.id);
    const later = () => inbox.answer(card.id, { choice: 'Later' });

    // The wait began after that screen loaded.
    expect.soft(later).toThrow('A task is waiting for this one');
    await look();
    await look();
    expect(raised()).toEqual([card.id]);
    // The card's own Retry stands in for Retry Dependency: one retry answer, not two.
    const combined = [...ships, 'Drop Dependency', 'Cancel Waiting Tasks'];
    expect(offered()).toEqual(combined);
    const ifLeft = (): string | undefined => {
      const open = failureCard();
      return open && briefOf(open)?.ifLeft;
    };
    expect(ifLeft()).toContain('The waiting tasks stay paused');
    expect(later).toThrow(); // no longer one of the card's answers

    // A restart, a stored card that still offers Later, and a later failure of the task all leave it held.
    state.write((ctx) => {
      const stored = getInboxItem(ctx.tx, card.id);
      updateInboxItem(ctx, card.id, {
        options: [...stored.options, { label: 'Later', description: 'Leaves it' }],
      });
    });
    sweep = newSweep();
    await look();
    expect(offered()).toEqual(combined);
    state.write((ctx) => {
      flagFailedRun(ctx, getWorkstream(db, dead.workstream.id), {
        body: 'It failed again.',
        ...batchCardFields({ id: dead.workstream.id, batchId: batch.id }),
      });
    });
    expect(offered()).not.toContain('Later');
    expect(getTask(db, waiter.task.id).dependsOn).toEqual([dead.task.id]);
    expect(getWorkstream(db, waiter.workstream.id).state).toBe(WorkstreamState.Queued);
    expect(listSessions(db, waiter.workstream.id)).toEqual([]);
    expect(getWorkstream(db, dead.workstream.id).state).toBe(WorkstreamState.Failed);

    // With nobody waiting, Later is back and closes the card for good. Only the sweep runs from here, since
    // the scheduler would start the released task.
    state.write((ctx) => {
      dropDependency(ctx, waiter.task.id, dead.task.id);
    });
    sweep.sweep();
    expect(offered()).toContain('Later');
    expect(ifLeft()).toBe('Stays here, and the task goes no further, until you answer.');
    later();
    sweep.sweep();
    expect(raised()).toEqual([card.id]);

    // A task that starts waiting afterwards is a new blocker, and is asked about.
    state.write((ctx) => addPrerequisite(ctx, waiter.task.id, dead.task.id));
    sweep.sweep();
    expect(raised()).toHaveLength(2);
  });

  it('counts the hand-offs of later sessions that repeat a landed wait, so their run ends the step', async () => {
    const script: FakeScriptBook['Alpha'] = [];
    engine = await createTestEngine({ Alpha: script });
    const { task, workstream } = engine.addTask('Alpha');
    const prerequisite = engine.state.write((ctx) =>
      insertTask(ctx, task.projectId, {
        title: 'Attribute the deal history',
        acceptanceCriteria: ['x'],
        areas: ['api'],
      }),
    );
    // Each later session repeats the first one's wait under its opId and hands off, changing nothing.
    const repeats = (n: number) => [
      waitOn(prerequisite.id),
      handOff(`op-repeat-h${String(n)}`),
      turn,
    ];
    script.push(
      [waitOn(prerequisite.id), handOff('op-repeat-h0'), turn],
      repeats(1),
      repeats(2),
      repeats(3),
      repeats(4),
      [turn],
    );
    const { db } = engine.store;
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(getWorkstream(db, workstream.id).state).toBe(WorkstreamState.Queued);

    engine.state.write((ctx) => {
      setTaskStatus(ctx, prerequisite.id, TaskStatus.Done);
    });
    engine.launch(workstream.id);
    await engine.runner.idle();

    // The wait has ended, so each repeat's hand-off is one nobody asked for, and three end the step.
    expect.soft(getWorkstream(db, workstream.id).state).toBe(WorkstreamState.Done);
    expect.soft(listSessions(db, workstream.id)).toHaveLength(4);
  });
});
