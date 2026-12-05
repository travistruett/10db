import {
  BatchState,
  Delivery,
  PullRequestChecks,
  PullRequestState,
  RequiredChecksState,
  type TaskId,
} from '@10db/contracts';
import type { NightReportBatch, NightReportInputs } from '@10db/db';

// Who a run's work is credited to, and whether a landing counts. Both are rules the night report's numbers rest
// on, so they live apart from the sums.

export const Landing = { Verified: 'verified', Unverified: 'unverified', None: 'none' } as const;
export type Landing = (typeof Landing)[keyof typeof Landing];

/**
 * Whether a batch landed, and whether the check on the landed change was green. A batch delivered by pull request
 * landed when the pull request merged, and is verified when its checks (or its required checks) were last read
 * passing; main's own CI after the merge is not read. A local batch landed when it shipped, and is verified when its ship check exited 0.
 */
export function judgeLanding(batch: NightReportBatch, delivery: string): Landing {
  if (batch.state !== BatchState.Shipped) return Landing.None;
  if (delivery === Delivery.PullRequest) {
    if (batch.prState !== PullRequestState.Merged) return Landing.None;
    const green =
      batch.prChecks === PullRequestChecks.Passing ||
      batch.prRequiredState === RequiredChecksState.Passing;
    return green ? Landing.Verified : Landing.Unverified;
  }
  return batch.gateExitCode === 0 ? Landing.Verified : Landing.Unverified;
}

// Titles the loop gives the tasks it files. A task carrying one without a recorded parent is still loop-filed.
const FOLLOW_UP_TITLES = [
  /^Resolve the open findings of "?(.*?)"?$/s,
  /^Meet the acceptance criteria of (.*)$/s,
] as const;
const UNLINKED_LOOP_TITLES = [/^Fix CI: /, /^Fix flaky test file /] as const;

export interface RootOf {
  /** The builder- or goal-authored task the work is credited to; null for loop-filed work with no findable root. */
  readonly root: TaskId | null;
  readonly loopFiled: boolean;
}

/** Resolves a task to its root: up its follow-up parents, a CI fix's source batch, and the title the loop gave it. */
export function createRootResolver(inputs: NightReportInputs): (taskId: TaskId) => RootOf {
  const tasks = new Map(inputs.tasks.map((t) => [t.id, t]));
  const recorded = new Map(inputs.followUpSources.map((f) => [f.taskId, f.sourceTaskId]));
  const batches = new Map<string, NightReportBatch>(inputs.batches.map((b) => [b.id, b]));
  const tasksOfBatch = new Map<string, TaskId[]>();
  const batchOfTask = new Map<TaskId, string>();
  for (const run of inputs.runs) {
    if (run.batchId === null) continue;
    batchOfTask.set(run.taskId, run.batchId);
    const list = tasksOfBatch.get(run.batchId) ?? [];
    if (!list.includes(run.taskId)) list.push(run.taskId);
    tasksOfBatch.set(run.batchId, list);
  }
  const byTitle = new Map<string, NightReportInputs['tasks'][number][]>();
  for (const t of inputs.tasks)
    byTitle.set(`${t.projectId}\n${t.title}`, [
      ...(byTitle.get(`${t.projectId}\n${t.title}`) ?? []),
      t,
    ]);

  const earliest = (ids: readonly TaskId[], not: TaskId): TaskId | null => {
    const found = ids
      .filter((id) => id !== not)
      .map((id) => tasks.get(id))
      .filter((t) => t !== undefined)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return found[0]?.id ?? null;
  };

  const parentOf = (taskId: TaskId): TaskId | null => {
    const task = tasks.get(taskId);
    if (task === undefined) return null;
    const known = recorded.get(taskId);
    if (known !== undefined) return known;
    const batchId = batchOfTask.get(taskId);
    const source = batchId === undefined ? undefined : batches.get(batchId)?.ciFixOf;
    if (source !== undefined && source !== null) {
      const found = earliest(tasksOfBatch.get(source) ?? [], taskId);
      if (found !== null) return found;
    }
    for (const pattern of FOLLOW_UP_TITLES) {
      const named = pattern.exec(task.title)?.[1];
      if (named === undefined) continue;
      const candidates = (byTitle.get(`${task.projectId}\n${named}`) ?? []).filter(
        (t) => t.id !== taskId && t.createdAt <= task.createdAt,
      );
      const latest = candidates.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      if (latest !== undefined) return latest.id;
    }
    return null;
  };

  const cache = new Map<TaskId, RootOf>();
  return (taskId) => {
    const cached = cache.get(taskId);
    if (cached !== undefined) return cached;
    const seen = new Set<TaskId>([taskId]);
    let root = taskId;
    for (
      let parent = parentOf(root);
      parent !== null && !seen.has(parent);
      parent = parentOf(root)
    ) {
      seen.add(parent);
      root = parent;
    }
    const title = tasks.get(root)?.title ?? '';
    const patterned =
      FOLLOW_UP_TITLES.some((p) => p.test(title)) ||
      UNLINKED_LOOP_TITLES.some((p) => p.test(title));
    const result: RootOf = {
      root: patterned ? null : root,
      loopFiled: root !== taskId || patterned,
    };
    cache.set(taskId, result);
    return result;
  };
}
