import {
  Delivery,
  InboxState,
  mintId,
  PullRequestChecks,
  PullRequestState,
  Rigor,
  TaskStatus,
  WorkspaceMode,
  WorkstreamState,
  type AutoStartHold,
  type TaskDto,
  type TaskId,
} from '@10db/contracts';
import {
  acquireClaims,
  FOLDER_CLAIM,
  getTask,
  insertBatch,
  insertPass,
  insertSkipFollowUp,
  insertTask,
  insertWorkstream,
  listInbox,
  pageActivity,
  listWorkstreams,
  patchProject,
  patchTask,
  recordPullRequestStatus,
  schema,
  setTaskStatus,
} from '@10db/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createEventBus } from '../events';
import { createFolderHold } from '../folder-hold';
import { createGit } from '../git';
import { createAutoStartNotices } from '../inbox';
import { createLinearStartGate, linearStartHolds } from '../linear';
import { silentLogger } from '../log';
import { createLanePull, createQueueWaits, createScheduler } from '../scheduler';
import { startTaskWithPlan } from '../team';
import { createTestEngine, type TestEngine } from '../../test/engine';

let engine: TestEngine;
afterEach(async () => {
  await engine.close();
});

/** A session that does one commit and ends. */
const finish = (name: string) => [
  [
    {
      do: 'tool' as const,
      toolName: 'Write',
      input: { file_path: `src/api/${name}.txt`, content: 'x' },
    },
    {
      do: 'mcp' as const,
      tool: 'commit',
      args: { opId: `op-${name}-001`, paths: [`src/api/${name}.txt`], message: `Commit ${name}` },
    },
    { do: 'turn_complete' as const },
  ],
];

/** Starts the task's run in Your folder: the pull takes only copy tasks, and these runs need no cut. */
function startInFolder(taskId: TaskId, opts: Parameters<typeof startTaskWithPlan>[2]): void {
  engine.state.write((ctx) => patchTask(ctx, taskId, { workspaceMode: WorkspaceMode.Shared }));
  startTaskWithPlan(engine.state, taskId, opts);
}

/** An engine whose scheduler runs the lane pull after each tick, and what each test turns. */
async function pulling(
  book: Parameters<typeof createTestEngine>[0],
  project: Parameters<typeof createTestEngine>[1] = {},
) {
  engine = await createTestEngine(book, { localCopies: true, ...project });
  const knobs = { held: false, refuse: true, globalCap: 4, unfit: '' };
  const tried: string[] = [];
  const caps = {
    get global() {
      return knobs.globalCap;
    },
  };
  const waits = createQueueWaits({ state: engine.state, clock: engine.clock });
  /** What each linked issue's start check answers, by issue key, and the tasks checked. */
  const linear = { holds: new Map<string, AutoStartHold>(), checked: [] as string[] };
  const linearGate = createLinearStartGate({
    state: engine.state,
    clock: engine.clock,
    logger: silentLogger,
    // The reporter's model run reads Linear; here each issue answers what the test set.
    check: (taskId) => {
      const task = getTask(engine.store.db, taskId);
      linear.checked.push(task.title);
      return Promise.resolve(linear.holds.get(task.external?.id ?? '') ?? null);
    },
  });
  const lanePull = createLanePull({
    state: engine.state,
    clock: engine.clock,
    caps,
    waits,
    held: () => knobs.held,
    accounts: engine.accounts,
    ceiling: { reached: () => null, raise: () => undefined },
    notices: createAutoStartNotices({ state: engine.state }),
    joiningProblem: () => null,
    copyUnfit: (_project, task) => (task.title === knobs.unfit ? 'set a gate command first' : null),
    linearGate,
    start: (task) => {
      tried.push(task.title);
      if (knobs.refuse && task.title === 'Refused') throw new Error('the checkout has changes');
      startInFolder(task.id, { selfStarted: true, pulled: true });
    },
    logger: silentLogger,
  });
  const scheduler = createScheduler({
    folderHold: createFolderHold({ state: engine.state, bus: createEventBus() }),
    state: engine.state,
    clock: engine.clock,
    caps,
    instanceId: 'test-daemon',
    leaseMs: 60_000,
    tickMs: 2_000,
    logger: silentLogger,
    runner: engine.runner,
    accounts: { ...engine.accounts, prepare: () => undefined },
    branches: createGit(),
    onWrongBranch: () => undefined,
    onWorktreeMissing: () => undefined,
    keptWork: { ready: () => true },
    waits,
    pull: () => {
      lanePull.run();
    },
  });
  const projectId = engine.project.id;
  return {
    knobs,
    tried,
    linear,
    file: (
      title: string,
      dependsOn: readonly TaskId[] = [],
      area = 'api',
      issue: string | null = null,
    ): TaskDto =>
      engine.state.write((ctx) =>
        insertTask(ctx, projectId, {
          title,
          acceptanceCriteria: ['it works'],
          areas: [area],
          rigor: Rigor.Light,
          dependsOn: [...dependsOn],
          workspaceMode: WorkspaceMode.Worktree,
          ...(issue === null
            ? {}
            : {
                external: {
                  kind: 'linear' as const,
                  id: issue,
                  issueId: `issue-${issue}`,
                  url: `https://linear.app/ampsio/issue/${issue}`,
                },
              }),
        }),
      ),
    tick: async (): Promise<void> => {
      await scheduler.tick();
      await engine.runner.idle();
    },
    runs: () => listWorkstreams(engine.store.db, { projectId }),
    turn: (autoStart: boolean, autoStartPerDay = 2) =>
      engine.state.write((ctx) => patchProject(ctx, projectId, { autoStart, autoStartPerDay })),
  };
}

describe('the lane pull', () => {
  it('starts one Ready task into a free lane, up to the day’s limit, and only while on', async () => {
    const { knobs, tried, file, tick, runs, turn } = await pulling({
      First: finish('first'),
      Refused: finish('refused'),
    });

    file('Refused');
    file('First');
    file('Second');
    file('Third');

    // Off until the builder turns it on.
    await tick();
    expect(runs()).toHaveLength(0);

    // A capacity hold and a full cap pull nothing.
    turn(true);
    knobs.held = true;
    await tick();
    knobs.held = false;
    knobs.globalCap = 0;
    await tick();
    knobs.globalCap = 4;
    expect(tried).toEqual([]);

    // A refused start is not tried again, and the next pass takes the task below it.
    await tick();
    expect(runs()).toHaveLength(0);
    await tick();
    expect(tried).toEqual(['Refused', 'First']);
    expect(runs()).toMatchObject([{ taskTitle: 'First', state: 'QUEUED' }]);
    expect(runs()[0]?.pulledAt).not.toBeNull();

    // Off: nothing new starts, and the run already started goes on.
    turn(false);
    await tick();
    await tick();
    expect(runs()).toMatchObject([{ taskTitle: 'First', state: 'DONE' }]);

    // On again, up to the day's limit of two, with one notice, and no card, however many ticks find it reached.
    knobs.refuse = false;
    turn(true);
    await tick();
    expect(tried.at(-1)).toBe('Refused');
    await tick();
    await tick();
    await tick();
    expect(runs()).toHaveLength(2);
    const cards = listInbox(engine.store.db, { states: [InboxState.Open] }).filter((c) =>
      c.title.startsWith('Auto-start'),
    );
    expect(cards).toHaveLength(0);
    const limitNotices = pageActivity(engine.store.db, {
      project: engine.project.id,
      pageSize: 50,
    }).rows.filter((r) => r.line.startsWith("Auto-start reached today's limit"));
    expect(limitNotices).toHaveLength(1);
  });

  it('sends a task that can’t be a copy to Your folder and leaves it for the builder', async () => {
    const { knobs, tried, file, tick, turn, runs } = await pulling({});
    const unfit = file('Unfit');
    file('Fit');
    knobs.unfit = 'Unfit';

    turn(true);
    await tick();
    expect(tried).toEqual(['Fit']);
    expect(getTask(engine.store.db, unfit.id)).toMatchObject({
      workspaceMode: WorkspaceMode.Shared,
      placementReason: 'set a gate command first',
      workstreamId: null,
    });
    expect(runs().map((r) => r.taskTitle)).toEqual(['Fit']);
  });

  it('pulls beside a Workbench page that waits for the builder', async () => {
    const { tried, file, tick, turn } = await pulling({});
    const page = engine.state.write((ctx) =>
      insertTask(ctx, engine.project.id, {
        title: 'Page',
        acceptanceCriteria: ['it looks right'],
        areas: ['ui'],
      }),
    );
    engine.state.write((ctx) => {
      const { batch } = insertPass(ctx, {
        id: mintId('Pass'),
        projectId: engine.project.id,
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
        taskIds: [page.id],
      });
      insertWorkstream(ctx, page.id, {
        batchId: batch.id,
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
    });
    file('Next');

    turn(true);
    await tick();
    expect(tried).toEqual(['Next']);
  });

  it('pulls beside queued runs that wait for another task or for the builder', async () => {
    const { tried, file, tick, turn, runs } = await pulling(
      {},
      {
        areas: [
          { name: 'api', globs: ['src/api/**'] },
          { name: 'ui', globs: ['src/ui/**'] },
          { name: 'docs', globs: ['docs/**'] },
        ],
      },
    );
    const start = (task: TaskDto) => {
      startInFolder(task.id, {});
    };

    // Asked waits for the builder, holding Your folder. Dependent stays queued for it to finish, and
    // Behind for the folder.
    const asked = file('Asked');
    start(asked);
    start(file('Dependent', [asked.id]));
    start(file('Behind'));
    const run = runs().find((r) => r.taskId === asked.id);
    if (!run) throw new Error('Asked was not started');
    engine.state.write((ctx) => {
      ctx.tx
        .update(schema.workstreams)
        .set({ state: WorkstreamState.WaitingHuman })
        .where(eq(schema.workstreams.id, run.id))
        .run();
      acquireClaims(ctx, {
        projectId: engine.project.id,
        workstreamId: run.id,
        requests: [FOLDER_CLAIM],
        leaseExpiresAt: new Date(engine.clock.now().getTime() + 60_000).toISOString(),
      });
    });

    file('Next', [], 'ui');
    turn(true, 10);
    await tick();
    expect(tried).toEqual(['Next']);

    // Next waits for the folder too, but the pull started it and it has not launched: nothing is
    // pulled behind it.
    file('Later', [], 'docs');
    await tick();
    expect(tried).toEqual(['Next']);
    expect(runs().filter((r) => r.state === WorkstreamState.Queued)).toHaveLength(3);
  });

  it('passes over a task whose prerequisite ended or has not landed, and says which', async () => {
    const { tried, file, tick, turn, runs } = await pulling({});
    /** A prerequisite whose one run ended in `state`, with nothing in a batch. */
    const ended = (title: string, state: WorkstreamState): TaskDto => {
      const task = file(title);
      engine.state.write((ctx) => {
        const run = insertWorkstream(ctx, task.id, {
          first: { model: 'claude-sonnet-5-5', effort: 'medium' },
        });
        ctx.tx
          .update(schema.workstreams)
          .set({ state })
          .where(eq(schema.workstreams.id, run.id))
          .run();
      });
      return task;
    };
    // Not started, and in Your folder so the pull never takes it itself.
    const unfinished = file('Unfinished');
    engine.state.write((ctx) =>
      patchTask(ctx, unfinished.id, { workspaceMode: WorkspaceMode.Shared }),
    );
    const dependents = [
      file('After cancelled', [ended('Cancelled', WorkstreamState.Cancelled).id]),
      file('After failed', [ended('Failed', WorkstreamState.Failed).id]),
      file('After unfinished', [unfinished.id]),
    ];
    file('Other');

    turn(true, 10);
    await tick();
    expect(tried).toEqual(['Other']);
    expect(dependents.map((t) => getTask(engine.store.db, t.id).unmetDependencies)).toMatchObject([
      [{ title: 'Cancelled', hold: 'cancelled' }],
      [{ title: 'Failed', hold: 'failed' }],
      [{ title: 'Unfinished', hold: 'unfinished' }],
    ]);

    const other = runs().find((r) => r.taskTitle === 'Other');
    if (!other) throw new Error('Other was not started');
    engine.state.write((ctx) => {
      ctx.tx
        .update(schema.workstreams)
        .set({ state: 'DONE' })
        .where(eq(schema.workstreams.id, other.id))
        .run();
      setTaskStatus(ctx, unfinished.id, TaskStatus.Done);
    });
    await tick();
    expect(tried).toEqual(['Other', 'After unfinished']);
  });

  it('passes over a task whose dependency’s pull request is not merged until it merges', async () => {
    const { tried, file, tick, turn, runs } = await pulling({}, { delivery: Delivery.PullRequest });
    const landed = file('Landed');
    const status = (state: PullRequestState) => ({
      state,
      checks: PullRequestChecks.Passing,
      failingChecks: [],
      checkedAt: engine.clock.now().toISOString(),
      unknownReason: null,
    });
    const batchId = engine.state.write((ctx) => {
      const batch = insertBatch(ctx, {
        projectId: engine.project.id,
        title: 'Landed',
        baseBranch: 'main',
      });
      ctx.tx
        .update(schema.batches)
        .set({ state: 'SHIPPED', repo: 'o/r', prUrl: 'https://github.com/o/r/pull/1' })
        .where(eq(schema.batches.id, batch.id))
        .run();
      const run = insertWorkstream(ctx, landed.id, {
        batchId: batch.id,
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
      ctx.tx
        .update(schema.workstreams)
        .set({ state: 'DONE' })
        .where(eq(schema.workstreams.id, run.id))
        .run();
      setTaskStatus(ctx, landed.id, TaskStatus.Done);
      recordPullRequestStatus(ctx, batch.id, status(PullRequestState.Open));
      return batch.id;
    });
    file('Dependent', [landed.id]);
    file('Other');

    // Passed over, not tried: Start would refuse it, and a refused task is not tried again.
    turn(true, 10);
    await tick();
    expect(tried).toEqual(['Other']);

    // Other ends; Dependent still waits while the pull request is open.
    const other = runs().find((r) => r.taskTitle === 'Other');
    if (!other) throw new Error('Other was not started');
    engine.state.write((ctx) =>
      ctx.tx
        .update(schema.workstreams)
        .set({ state: 'DONE' })
        .where(eq(schema.workstreams.id, other.id))
        .run(),
    );
    await tick();
    expect(tried).toEqual(['Other']);

    engine.state.write((ctx) =>
      recordPullRequestStatus(ctx, batchId, status(PullRequestState.Merged)),
    );
    await tick();
    expect(tried).toEqual(['Other', 'Dependent']);
  });

  // Value: protects=ordinary pickup never starts a follow-up its source holds; fails_when=a free
  // lane takes a follow-up from the old base before the pull request is read or merged;
  // why_new=recovery and delivery core, escaped bug; no_claim=the change task's own starter.
  it('leaves a follow-up of an unmerged source and pulls other work past it', async () => {
    const { tried, file, tick, turn, runs } = await pulling({}, { delivery: Delivery.PullRequest });
    const source = file('Source');
    const follow = file('Follow-up');
    const batchId = engine.state.write((ctx) => {
      const batch = insertBatch(ctx, {
        projectId: engine.project.id,
        title: 'Source',
        baseBranch: 'main',
      });
      ctx.tx
        .update(schema.batches)
        .set({ state: 'SHIPPED', repo: 'o/r', prUrl: 'https://github.com/o/r/pull/1' })
        .where(eq(schema.batches.id, batch.id))
        .run();
      const run = insertWorkstream(ctx, source.id, {
        batchId: batch.id,
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
      ctx.tx
        .update(schema.workstreams)
        .set({ state: 'DONE' })
        .where(eq(schema.workstreams.id, run.id))
        .run();
      setTaskStatus(ctx, source.id, TaskStatus.Done);
      insertSkipFollowUp(ctx, {
        taskId: follow.id,
        sourceWorkstreamId: run.id,
        sourceBatchId: batch.id,
      });
      return batch.id;
    });
    file('Other');
    turn(true, 10);
    await tick();
    expect(tried).toEqual(['Other']);
    // Other ends and the first read finds the pull request open: the follow-up is still not pulled.
    const other = runs().find((r) => r.taskTitle === 'Other');
    if (!other) throw new Error('Other was not started');
    engine.state.write((ctx) =>
      ctx.tx
        .update(schema.workstreams)
        .set({ state: 'DONE' })
        .where(eq(schema.workstreams.id, other.id))
        .run(),
    );
    engine.state.write((ctx) =>
      recordPullRequestStatus(ctx, batchId, {
        state: PullRequestState.Open,
        checks: PullRequestChecks.Passing,
        failingChecks: [],
        checkedAt: engine.clock.now().toISOString(),
        unknownReason: null,
      }),
    );
    await tick();
    expect(tried).toEqual(['Other']);
  });

  it('waits for a linked task’s Linear check, then passes over one its issue holds', async () => {
    const { tried, linear, file, tick, turn } = await pulling({});
    const planned = file('Planned', [], 'api', 'AMP-110');
    const blocked = file('Blocked', [], 'api', 'AMP-111');
    file('Clear', [], 'api', 'AMP-112');
    linear.holds.set('AMP-110', { planFirst: true, blockedBy: [] });
    linear.holds.set('AMP-111', { planFirst: false, blockedBy: ['AMP-12'] });

    // Each linked task's issue is read before the pull takes it, and the tasks below wait for the answer.
    turn(true, 10);
    await tick();
    expect(linear.checked).toEqual(['Planned']);
    expect(tried).toEqual([]);
    await tick();
    await tick();
    expect(linear.checked).toEqual(['Planned', 'Blocked', 'Clear']);
    expect(tried).toEqual([]);

    // Held for planning first and for an open blocker; the clear one is pulled, and nothing is read again.
    await tick();
    expect(tried).toEqual(['Clear']);
    expect(linear.checked).toHaveLength(3);
    const holds = linearStartHolds(engine.store.db, [
      getTask(engine.store.db, planned.id),
      getTask(engine.store.db, blocked.id),
    ]);
    expect(Object.fromEntries(holds)).toEqual({
      [planned.id]: { planFirst: true, blockedBy: [] },
      [blocked.id]: { planFirst: false, blockedBy: ['AMP-12'] },
    });
  });
});
