import {
  BatchState,
  LEFT_OUT_NOTICE_KEY,
  PullRequestChecks,
  PullRequestState,
  TaskStatus,
  WorkstreamState as S,
  type BatchId,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { insertBatch, recordPullRequestStatus, transitionBatch } from './batches';
import { insertLocalCopy } from './local-copies';
import { addPrerequisite } from './prerequisites';
import type { Store } from './store';
import { dependenciesDone, dependencyWaits, insertTask, setTaskStatus } from './tasks';
import { createTestStore, seedProject } from './test-support';
import { insertWorkstream, setWorkstreamNotice, transitionWorkstream } from './workstreams';

let store: Store;
let close: () => void;
beforeEach(() => ({ store, close } = createTestStore()));
afterEach(() => {
  close();
});

const first = { model: 'claude-sonnet-5-5', effort: 'medium' } as const;

describe('dependenciesDone', () => {
  it('counts a dependency in an unlanded copy as done only for a dependent run in that copy', () => {
    const project = seedProject(store);
    const task = (title: string, dependsOn: TaskId[] = []) =>
      store.write((ctx) =>
        insertTask(ctx, project.id, {
          title,
          acceptanceCriteria: ['x'],
          areas: ['api'],
          dependsOn,
        }),
      ).value.id;
    const openBatch = (title: string): BatchId =>
      store.write((ctx) => {
        const batch = insertBatch(ctx, {
          projectId: project.id,
          title,
          baseBranch: 'main',
          worktreePath: `/tmp/${title}`,
        });
        return transitionBatch(ctx, batch.id, { to: BatchState.Open }).id;
      }).value;

    const dependency = task('A');
    const outside = task('B', [dependency]);
    const joined = task('C', [dependency]);
    const copy = openBatch('copy');
    store.write((ctx) => insertLocalCopy(ctx, { batchId: copy, teardownCommand: 'true' }));
    const run = store.write((ctx) => insertWorkstream(ctx, dependency, { batchId: copy, first }))
      .value.id;
    for (const to of [S.Starting, S.Running, S.Verifying, S.Done])
      store.write((ctx) => transitionWorkstream(ctx, run, { to, fence: null }));
    store.write((ctx) => {
      setTaskStatus(ctx, dependency, TaskStatus.Done);
    });

    expect(dependenciesDone(store.db, outside)).toBe(false);

    const other = openBatch('other');
    store.write((ctx) => insertWorkstream(ctx, outside, { batchId: other, first }));
    expect(dependenciesDone(store.db, outside)).toBe(false);

    store.write((ctx) => insertWorkstream(ctx, joined, { batchId: copy, first }));
    expect(dependenciesDone(store.db, joined)).toBe(true);

    store.write((ctx) => transitionBatch(ctx, copy, { to: BatchState.Shipping }));
    store.write((ctx) => transitionBatch(ctx, copy, { to: BatchState.Shipped }));
    expect(dependenciesDone(store.db, outside)).toBe(true);
  });

  /** Tasks, batches and runs in a pull-request project with worktree copies. */
  const pullRequestProject = () => {
    const project = seedProject(store, { delivery: 'pull_request', workspaceMode: 'worktree' });
    const task = (title: string, dependsOn: TaskId[] = []) =>
      store.write((ctx) =>
        insertTask(ctx, project.id, {
          title,
          acceptanceCriteria: ['x'],
          areas: ['api'],
          dependsOn,
        }),
      ).value.id;
    const openBatch = (title: string): BatchId =>
      store.write((ctx) => {
        const batch = insertBatch(ctx, {
          projectId: project.id,
          title,
          baseBranch: 'main',
          worktreePath: `/tmp/${title}`,
        });
        return transitionBatch(ctx, batch.id, { to: BatchState.Open }).id;
      }).value;
    const queue = (taskId: TaskId, batchId: BatchId) =>
      store.write((ctx) => insertWorkstream(ctx, taskId, { batchId, first })).value.id;
    const finish = (taskId: TaskId, batchId: BatchId) => {
      const run = queue(taskId, batchId);
      for (const to of [S.Starting, S.Running, S.Verifying, S.Done])
        store.write((ctx) => transitionWorkstream(ctx, run, { to, fence: null }));
      store.write((ctx) => {
        setTaskStatus(ctx, taskId, TaskStatus.Done);
      });
    };
    const ship = (batchId: BatchId, prUrl?: string) => {
      store.write((ctx) => transitionBatch(ctx, batchId, { to: BatchState.Shipping }));
      store.write((ctx) =>
        transitionBatch(ctx, batchId, {
          to: BatchState.Shipped,
          ...(prUrl === undefined ? {} : { patch: { prUrl } }),
        }),
      );
    };
    return { task, openBatch, queue, finish, ship };
  };

  it("holds a dependent in another pull request batch until the dependency's pull request merges", () => {
    const { task, openBatch, queue, finish, ship } = pullRequestProject();
    const pr = (batchId: BatchId, state: PullRequestState) =>
      store.write((ctx) =>
        recordPullRequestStatus(ctx, batchId, {
          state,
          checks: PullRequestChecks.Passing,
          failingChecks: [],
          checkedAt: ctx.now,
          unknownReason: null,
        }),
      );

    const dependency = task('A');
    const waiting = task('B', [dependency]);
    const joined = task('C', [dependency]);
    const own = openBatch('own');
    finish(dependency, own);
    queue(waiting, openBatch('other'));
    queue(joined, own);

    // Done, but its pull request is not open yet: its work is on no base the waiter can start from.
    expect(dependenciesDone(store.db, waiting)).toBe(false);
    expect(dependenciesDone(store.db, joined)).toBe(true);

    ship(own, 'https://github.com/o/r/pull/1');
    pr(own, PullRequestState.Open);
    expect(dependenciesDone(store.db, waiting)).toBe(false);

    pr(own, PullRequestState.Closed);
    expect(dependencyWaits(store.db, waiting).map((w) => w.ended)).toEqual(['unmerged']);

    pr(own, PullRequestState.Merged);
    expect(dependenciesDone(store.db, waiting)).toBe(true);

    // A batch that shipped with no pull request landed on the base by itself, as a pass's does at its close.
    const local = task('D');
    const after = task('E', [local]);
    const landed = openBatch('landed');
    finish(local, landed);
    queue(after, openBatch('later'));
    ship(landed);
    expect(dependenciesDone(store.db, after)).toBe(true);
  });

  it('keeps a dependent waiting on a failed run its merged pull request left out, not on one it shipped', () => {
    // Value: protects=a dependent never starts from a base that lacks its prerequisite's work;
    //   fails_when=a failed run in a merged batch releases its dependents whether or not it was left out;
    //   why_new=escaped bug: left-out work read as merged; no_claim=the daemon marks the run left out
    const { task, openBatch, queue, ship } = pullRequestProject();
    const dependency = task('A');
    const shippedAnyway = task('B');
    const dependent = task('P', [dependency]);
    const otherDependent = task('Q', [shippedAnyway]);
    const own = openBatch('own');
    const failed = (taskId: TaskId, leftOut: boolean): WorkstreamId => {
      const run = queue(taskId, own);
      for (const to of [S.Starting, S.Running, S.Failed])
        store.write((ctx) => transitionWorkstream(ctx, run, { to, fence: null }));
      if (leftOut)
        store.write((ctx) =>
          setWorkstreamNotice(ctx, run, {
            key: LEFT_OUT_NOTICE_KEY,
            tone: 'info',
            line: 'Left out',
            body: 'The batch shipped without it.',
          }),
        );
      return run;
    };
    const leftOutRun = failed(dependency, true);
    failed(shippedAnyway, false);
    ship(own, 'https://github.com/o/r/pull/1');
    store.write((ctx) =>
      recordPullRequestStatus(ctx, own, {
        state: PullRequestState.Merged,
        checks: PullRequestChecks.Passing,
        failingChecks: [],
        checkedAt: ctx.now,
        unknownReason: null,
      }),
    );

    expect(dependencyWaits(store.db, dependent)).toMatchObject([
      { taskId: dependency, ended: 'failed', failedRunId: leftOutRun },
    ]);
    expect(dependenciesDone(store.db, dependent)).toBe(false);
    expect(dependenciesDone(store.db, otherDependent)).toBe(true);

    // A newer attempt is judged by its own state: it satisfies the dependency once it lands.
    const retry = openBatch('retry');
    const run = queue(dependency, retry);
    for (const to of [S.Starting, S.Running, S.Verifying, S.Done])
      store.write((ctx) => transitionWorkstream(ctx, run, { to, fence: null }));
    store.write((ctx) => {
      setTaskStatus(ctx, dependency, TaskStatus.Done);
    });
    ship(retry);
    expect(dependenciesDone(store.db, dependent)).toBe(true);
  });

  it('says a dependency waits for this task when its unshipped batch has a member waiting on this task', () => {
    const { task, openBatch, queue, finish } = pullRequestProject();
    // A and B share a batch; P waits on A from its own batch; B then waits on P, as wait_on_prerequisite adds.
    const a = task('A');
    const b = task('B');
    const p = task('P', [a]);
    const shared = openBatch('shared');
    finish(a, shared);
    queue(b, shared);
    queue(p, openBatch('own'));

    expect(dependencyWaits(store.db, p).map((w) => [w.merge, w.waitsForThis])).toEqual([
      ['ship', false],
    ]);

    store.write((ctx) => addPrerequisite(ctx, b, p));
    expect(dependencyWaits(store.db, p).map((w) => [w.merge, w.waitsForThis])).toEqual([
      ['ship', true],
    ]);
  });

  it('finds the cycle through a separate copy that has not landed', () => {
    const { task, openBatch, queue, finish } = pullRequestProject();
    const a = task('A');
    const b = task('B');
    const p = task('P', [a]);
    const copy = openBatch('copy');
    store.write((ctx) => insertLocalCopy(ctx, { batchId: copy, teardownCommand: 'true' }));
    finish(a, copy);
    const waiter = queue(b, copy);
    queue(p, openBatch('own'));
    store.write((ctx) => addPrerequisite(ctx, b, p));

    expect(dependencyWaits(store.db, p).map((w) => [w.landing, w.cycle])).toEqual([
      [true, { taskId: b, taskTitle: 'B', dependsOnId: p, dependsOnTitle: 'P', runId: waiter }],
    ]);
  });

  it('names one task of a cycle that runs through two batches', () => {
    const { task, openBatch, queue, finish } = pullRequestProject();
    // X holds A and B, Y holds C and D: P waits for X to ship, B for Y, and D for P.
    const a = task('A');
    const b = task('B');
    const c = task('C');
    const d = task('D');
    const p = task('P', [a]);
    const x = openBatch('x');
    const y = openBatch('y');
    finish(a, x);
    finish(c, y);
    queue(b, x);
    queue(d, y);
    queue(p, openBatch('own'));
    store.write((ctx) => addPrerequisite(ctx, b, c));
    store.write((ctx) => addPrerequisite(ctx, d, p));

    const named = [p, b, d].filter((id) =>
      dependencyWaits(store.db, id).some((w) => w.waitsForThis),
    );
    expect(named).toHaveLength(1);
  });

  it('finds no cycle through a member that is finishing', () => {
    const { task, openBatch, queue, finish } = pullRequestProject();
    const a = task('A');
    const b = task('B');
    const p = task('P', [a]);
    const shared = openBatch('shared');
    finish(a, shared);
    const verifying = queue(b, shared);
    for (const to of [S.Starting, S.Running, S.Verifying])
      store.write((ctx) => transitionWorkstream(ctx, verifying, { to, fence: null }));
    queue(p, openBatch('own'));
    store.write((ctx) => addPrerequisite(ctx, b, p));

    expect(dependencyWaits(store.db, p).map((w) => w.waitsForThis)).toEqual([false]);
  });
});
