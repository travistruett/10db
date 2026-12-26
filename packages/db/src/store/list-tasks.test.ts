import {
  BatchState,
  CiStopped,
  Delivery,
  ExternalKind,
  FixBatchKind,
  GoalStatus,
  LEFT_OUT_NOTICE_KEY,
  PullRequestChecks,
  PullRequestState,
  TaskStatus,
  WorkstreamState as S,
  type BatchId,
  type TaskId,
} from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { insertBatch, patchBatch, recordPullRequestStatus, transitionBatch } from './batches';
import { goalDigest } from './goal-digest';
import { insertGoal } from './goals';
import { insertLocalCopy } from './local-copies';
import { patchProject } from './projects';
import type { Store } from './store';
import {
  getTask,
  getTasks,
  insertFollowUpTask,
  insertTask,
  listOwnLinearTaskIds,
  listOpenTasks,
  listTasks,
  listTaskWindowPlaces,
  readTaskWindow,
  setTaskStatus,
} from './tasks';
import { insertPerson } from './team';
import { createTestStore, seedProject, openBatch, seedTask } from './test-support';
import { insertWorkstream, setWorkstreamNotice, transitionWorkstream } from './workstreams';

let store: Store;
let close: () => void;
beforeEach(() => ({ store, close } = createTestStore()));
afterEach(() => {
  close();
});

const first = { model: 'claude-sonnet-5-5', effort: 'medium' } as const;

describe('listTasks', () => {
  it('owes criteria only for a task the builder wrote with none', () => {
    const project = seedProject(store);
    const { unsaid, said, followUp } = store.write((ctx) => {
      const own = { title: 'Export invoices', areas: ['api'] };
      return {
        unsaid: insertTask(ctx, project.id, { ...own, acceptanceCriteria: [] }),
        said: insertTask(ctx, project.id, { ...own, acceptanceCriteria: ['It works'] }),
        followUp: insertFollowUpTask(
          ctx,
          insertTask(ctx, project.id, { ...own, acceptanceCriteria: ['x'] }).id,
          {
            title: 'The export names its columns',
            description: 'The header row is missing.',
          },
        ),
      };
    }).value;
    expect([unsaid, said, followUp].map((task) => task.criteriaOwed)).toEqual([
      true,
      undefined,
      undefined,
    ]);
  });

  it('reuses graph and latest-run facts while hydrating only selected Board tasks', () => {
    const project = seedProject(store);
    const tasks = Array.from(
      { length: 80 },
      (_, index) =>
        store.write((ctx) =>
          insertTask(ctx, project.id, {
            title: `Task ${String(index)}`,
            acceptanceCriteria: ['x'],
            areas: ['api'],
          }),
        ).value,
    );
    const chosen = new Set(tasks.slice(-12).map((task) => task.id));

    const separatePrepare = vi.spyOn(store.db.$client, 'prepare');
    const separatePlaces = listTaskWindowPlaces(store.db, project.id);
    const separateTasks = listTasks(store.db, project.id).filter((task) => chosen.has(task.id));
    const separateQueries = separatePrepare.mock.calls.length;
    separatePrepare.mockRestore();

    const combinedPrepare = vi.spyOn(store.db.$client, 'prepare');
    const combined = readTaskWindow(store.db, project.id);
    const combinedTasks = combined.tasks(chosen);
    const combinedQueries = combinedPrepare.mock.calls.length;
    combinedPrepare.mockRestore();

    expect(combined.places).toEqual(separatePlaces);
    expect(combinedTasks).toEqual(separateTasks);
    expect(combinedQueries).toBeLessThan(separateQueries);
  });

  it('projects only visible tasks with their own Linear link in Board order', () => {
    const project = seedProject(store);
    const add = (title: string, linked: boolean) =>
      store.write((ctx) =>
        insertTask(ctx, project.id, {
          title,
          acceptanceCriteria: ['x'],
          areas: ['api'],
          ...(linked
            ? {
                external: {
                  kind: ExternalKind.Linear,
                  id: `AMP-${title}`,
                  issueId: `issue-${title}`,
                  url: `https://linear.app/acme/issue/AMP-${title}`,
                },
              }
            : {}),
        }),
      ).value;
    const first = add('1', true);
    for (let index = 0; index < 200; index++) add(`unlinked-${String(index)}`, false);
    const second = add('2', true);

    const prepare = vi.spyOn(store.db.$client, 'prepare');
    expect(listOwnLinearTaskIds(store.db, project.id)).toEqual([first.id, second.id]);
    expect(prepare).toHaveBeenCalledTimes(1);
    prepare.mockRestore();
  });

  it('reads every task as getTask does, in a number of queries that does not grow with the tasks', () => {
    const project = seedProject(store);
    const task = (title: string, dependsOn: TaskId[] = []) =>
      seedTask(store, project.id, title, dependsOn).id;
    const copyBatch = (title: string): BatchId => openBatch(store, project.id, title);
    const finish = (taskId: TaskId, batchId: BatchId | null) => {
      const run = store.write((ctx) => insertWorkstream(ctx, taskId, { batchId, first })).value.id;
      for (const to of [S.Starting, S.Running, S.Verifying, S.Done])
        store.write((ctx) => transitionWorkstream(ctx, run, { to, fence: null }));
      store.write((ctx) => {
        setTaskStatus(ctx, taskId, TaskStatus.Done);
      });
    };
    const expectSameAsGetTask = () => {
      const listed = listTasks(store.db, project.id);
      expect(listed.map((t) => t.id).sort()).toEqual(tasks.slice().sort());
      expect(listed).toEqual(listed.map((t) => getTask(store.db, t.id)));
      expect(listOpenTasks(store.db, project.id)).toEqual(
        listed.filter((t) => t.status === TaskStatus.Open),
      );
      return listed;
    };

    const dependency = task('A');
    const outside = task('B', [dependency]);
    const joined = task('C', [dependency]);
    const idle = task('D');
    const tasks = [dependency, outside, joined, idle];
    expect(expectSameAsGetTask().find((t) => t.id === outside)?.boardStatus).toBe('backlog');

    const copy = copyBatch('copy');
    store.write((ctx) => insertLocalCopy(ctx, { batchId: copy, teardownCommand: 'true' }));
    finish(dependency, copy);
    store.write((ctx) => insertWorkstream(ctx, joined, { batchId: copy, first }));
    store.write((ctx) => insertWorkstream(ctx, outside, { batchId: copyBatch('other'), first }));
    const afterCopy = expectSameAsGetTask();
    // A dependency in a copy that has not landed holds up a dependent outside it, not one inside it.
    expect(afterCopy.find((t) => t.id === outside)?.boardStatus).toBe('in_progress');

    store.write((ctx) => transitionBatch(ctx, copy, { to: BatchState.Shipping }));
    store.write((ctx) => transitionBatch(ctx, copy, { to: BatchState.Shipped }));
    expectSameAsGetTask();

    const queries = (): number => {
      const prepare = vi.spyOn(store.db.$client, 'prepare');
      listTasks(store.db, project.id);
      const count = prepare.mock.calls.length;
      prepare.mockRestore();
      return count;
    };
    const few = queries();
    expect(few).toBeGreaterThan(0);
    for (let n = 0; n < 12; n++) finish(task(`More ${String(n)}`, [dependency]), null);
    expect(queries()).toBe(few);
  });

  it('shares a stopped original pull request with its shipped repair in every task read', () => {
    const project = seedProject(store);
    const task = store.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Repair the failed checks',
        acceptanceCriteria: ['x'],
        areas: ['api'],
      }),
    ).value;
    const pullRequest = 'https://github.com/acme/widgets/pull/106';
    const shippedBatch = (title: string, ciFixOf?: BatchId): BatchId =>
      store.write((ctx) => {
        const batch = insertBatch(ctx, {
          projectId: project.id,
          title,
          baseBranch: 'main',
          worktreePath: `/tmp/${title}`,
          ...(ciFixOf === undefined
            ? {}
            : { ciFix: { of: ciFixOf, head: 'a'.repeat(40), kind: FixBatchKind.Ci } }),
        });
        transitionBatch(ctx, batch.id, { to: BatchState.Open });
        transitionBatch(ctx, batch.id, { to: BatchState.Shipping });
        transitionBatch(ctx, batch.id, { to: BatchState.Shipped, patch: { prUrl: pullRequest } });
        recordPullRequestStatus(ctx, batch.id, {
          state: PullRequestState.Open,
          checks: PullRequestChecks.Failing,
          failingChecks: [{ name: 'unit', url: `${pullRequest}/checks` }],
          checkedAt: '2026-12-13T12:00:00.000Z',
          unknownReason: null,
        });
        return batch.id;
      }).value;
    const root = shippedBatch('Original');
    const repair = shippedBatch('Repair', root);
    store.write((ctx) => patchBatch(ctx, root, { ciStopped: CiStopped.Limit }));
    const run = store.write((ctx) => insertWorkstream(ctx, task.id, { batchId: repair, first }))
      .value.id;
    for (const to of [S.Starting, S.Running, S.Verifying, S.Done])
      store.write((ctx) => transitionWorkstream(ctx, run, { to, fence: null }));
    store.write((ctx) => {
      setTaskStatus(ctx, task.id, TaskStatus.Done);
    });

    const assertBlocked = (read: ReturnType<typeof getTask>) => {
      expect(read.boardStatus).toBe('blocked');
      expect(read.blocked).toEqual({
        why: 'CI still fails after each fix',
        next: 'Fix the failing checks on PR #106. This task moves to Done on merge',
      });
    };
    assertBlocked(getTask(store.db, task.id));
    const paged = getTasks(store.db, [task.id])[0];
    const listed = listTasks(store.db, project.id).find((row) => row.id === task.id);
    if (paged === undefined || listed === undefined)
      throw new Error('The repair task was not read');
    assertBlocked(paged);
    assertBlocked(listed);

    // The repair follows the root's current stop: lifting it returns In Review without changing the repair.
    store.write((ctx) => patchBatch(ctx, root, { ciStopped: null }));
    expect(getTask(store.db, task.id).boardStatus).toBe('in_review');

    // A different pull request never borrows the root's stop.
    store.write((ctx) => {
      patchBatch(ctx, root, { ciStopped: CiStopped.Limit });
      patchBatch(ctx, repair, { prUrl: 'https://github.com/acme/widgets/pull/107' });
    });
    expect(getTask(store.db, task.id).boardStatus).toBe('in_review');
  });

  it('keeps a failed run its shipped pull request left out Blocked, in every read, beside its sibling', () => {
    // A left-out task must not show Done once its batch ships.
    const project = seedProject(store);
    const task = (title: string, dependsOn: TaskId[] = []) =>
      seedTask(store, project.id, title, dependsOn);
    const owner = store.write((ctx) => insertPerson(ctx, { handle: 'sam', name: 'Sam' })).value;
    const { goal, taskIds } = store.write((ctx) =>
      insertGoal(ctx, project.id, {
        ownerId: owner.id,
        brief: {
          title: 'Ship two things',
          objective: 'Both ship',
          tasks: [
            { key: 'left', title: 'Left out', criteria: ['x'], areas: ['api'] },
            { key: 'sibling', title: 'Sibling', criteria: ['x'], areas: ['api'] },
          ],
        },
      }),
    ).value;
    const taskOfKey = (key: string) => {
      const id = taskIds.get(key);
      if (id === undefined) throw new Error('the goal made no task');
      return getTask(store.db, id);
    };
    const leftOut = taskOfKey('left');
    const sibling = taskOfKey('sibling');
    const dependent = task('Waits on the left-out one', [leftOut.id]);
    const pullRequest = 'https://github.com/acme/widgets/pull/108';
    const batch = store.write((ctx) => {
      const made = insertBatch(ctx, {
        projectId: project.id,
        title: 'Shipped without one',
        baseBranch: 'main',
        worktreePath: '/tmp/shipped-without-one',
      });
      transitionBatch(ctx, made.id, { to: BatchState.Open });
      return made.id;
    }).value;
    const walk = (taskId: TaskId, to: S[]) => {
      const run = store.write((ctx) => insertWorkstream(ctx, taskId, { batchId: batch, first }))
        .value.id;
      for (const state of to)
        store.write((ctx) => transitionWorkstream(ctx, run, { to: state, fence: null }));
      return run;
    };
    const leftOutRun = walk(leftOut.id, [S.Starting, S.Running, S.Failed]);
    store.write((ctx) =>
      setWorkstreamNotice(ctx, leftOutRun, {
        key: LEFT_OUT_NOTICE_KEY,
        tone: 'info',
        line: 'Left out',
        body: 'The batch shipped without it.',
      }),
    );
    walk(sibling.id, [S.Starting, S.Running, S.Verifying, S.Done]);
    store.write((ctx) => {
      setTaskStatus(ctx, sibling.id, TaskStatus.Done);
      transitionBatch(ctx, batch, { to: BatchState.Shipping });
      transitionBatch(ctx, batch, { to: BatchState.Shipped, patch: { prUrl: pullRequest } });
    });
    const pr = (state: PullRequestState) =>
      store.write((ctx) =>
        recordPullRequestStatus(ctx, batch, {
          state,
          checks: PullRequestChecks.Passing,
          failingChecks: [],
          checkedAt: '2026-12-16T12:00:00.000Z',
          unknownReason: null,
        }),
      );

    const reads = (id: TaskId) => {
      const found = [
        getTask(store.db, id),
        getTasks(store.db, [id])[0],
        listTasks(store.db, project.id).find((row) => row.id === id),
      ];
      return found.map((read) => {
        if (read === undefined) throw new Error('The task was not read');
        return read;
      });
    };
    for (const state of [PullRequestState.Open, PullRequestState.Merged]) {
      pr(state);
      for (const read of reads(leftOut.id)) {
        expect(read.boardStatus).toBe('blocked');
        expect(read.blocked?.next).toBe(
          'Start the task again from its drawer to run it in a new batch',
        );
      }
      for (const read of reads(sibling.id))
        expect(read.boardStatus).toBe(state === PullRequestState.Open ? 'in_review' : 'done');
      expect(goalDigest(store.db, goal.id, null).status).toBe(GoalStatus.Failed);
      for (const read of reads(dependent.id))
        expect(read.unmetDependencies).toEqual([
          { taskId: leftOut.id, title: 'Left out', hold: 'failed' },
        ]);
    }
  });

  it('says to start again a failed run with no batch once its project ships pull requests', () => {
    const project = seedProject(store);
    const task = seedTask(store, project.id, 'Ran before pull requests');
    const run = store.write((ctx) => insertWorkstream(ctx, task.id, { first })).value.id;
    for (const state of [S.Starting, S.Running, S.Failed])
      store.write((ctx) => transitionWorkstream(ctx, run, { to: state, fence: null }));
    expect(getTask(store.db, task.id).blocked?.startAgain).toBeUndefined();

    store.write((ctx) => patchProject(ctx, project.id, { delivery: Delivery.PullRequest }));

    const expected = {
      next: 'Start it from the Board to run it in a new batch, or Close Task',
      startAgain: true,
    };
    expect(getTask(store.db, task.id).blocked).toMatchObject(expected);
    expect(listTasks(store.db, project.id)[0]?.blocked).toMatchObject(expected);
  });
});
