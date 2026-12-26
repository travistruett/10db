import {
  BatchState,
  AcceptanceVerdict,
  OWNED_MEASURE_NOTE,
  PullRequestChecks,
  PullRequestState,
  RequiredChecksState,
  type TaskId,
} from '@10db/contracts';
import type { NightReportBatch, NightReportInputs, NightReportRunRows } from '@10db/db';

// Who a run's work is credited to, and whether a landing counts. Both are rules the night report's numbers rest
// on, so they live apart from the sums.

export const Landing = {
  Verified: 'verified',
  /** Its check was green, but a target 10db times at landing was not met. */
  TargetNotMet: 'target_not_met',
  /** Its check was green, but a target 10db times at landing has no reading. */
  TargetUnread: 'target_unread',
  /** Its check on the landed change was not green. */
  Unverified: 'unverified',
  None: 'none',
} as const;
export type Landing = (typeof Landing)[keyof typeof Landing];

export interface LandingJudgement {
  readonly landing: Landing;
  /** When the change reached the base: the merge for a pull request, the ship for a local batch. */
  readonly at: string | null;
}

/**
 * Whether a batch landed, when, and whether the check on the landed change was green, judged by how the batch was
 * delivered (a pull request URL), not by the project's mode now. A pull request landed when GitHub merged it (with no
 * recorded merge time it falls in no night: neither the open nor a later read of it is the merge) and is verified when
 * it merged by auto-merge or its required checks read passing; a pre-merge pass of the other checks alone is not
 * enough, and main's own CI after the merge is not read.
 * A local batch landed when it shipped and is verified when its last ship check was the full check and exited 0: a
 * rerun of failing test files that passed leaves it unverified.
 */
export function judgeLanding(batch: NightReportBatch): LandingJudgement {
  if (batch.state !== BatchState.Shipped) return { landing: Landing.None, at: null };
  if (batch.prUrl !== null) {
    if (batch.prState !== PullRequestState.Merged) return { landing: Landing.None, at: null };
    const required = batch.prRequiredState;
    // Auto-merge stands in for a read of the required checks only while that read is pending or missing.
    const unread = required === null || required === RequiredChecksState.Pending;
    const green =
      required === RequiredChecksState.Passing ||
      (unread && batch.autoMerge) ||
      ((required === null || required === RequiredChecksState.None) &&
        batch.prChecks === PullRequestChecks.Passing);
    return {
      landing: green ? Landing.Verified : Landing.Unverified,
      at: batch.prMergedAt,
    };
  }
  const first = batch.gates[0];
  const last = batch.gates.at(-1);
  const green =
    first === undefined || last === undefined
      ? batch.gateExitCode === 0
      : last.exitCode === 0 && last.command === first.command;
  return { landing: green ? Landing.Verified : Landing.Unverified, at: batch.shippedAt };
}

/** What a run's task asks for now, and what the builder has accepted of it (`acceptedCriteria`). */
export interface RunStanding {
  readonly criteria: readonly string[];
  readonly accepted: ReadonlySet<string>;
}

/**
 * What a run's stored acceptance rows say of the targets 10db times at landing, or null when none is open. A
 * target is a criterion the last read before the landing left to 10db, as the landing sweep takes it; its
 * result is the newest row's, which is the landing's once the sweep wrote it. One the builder accepted, or the
 * task no longer names, is not open, as for `isVerified`. Nothing is measured here.
 */
function openTarget(
  rows: NightReportRunRows['acceptance'],
  standing: () => RunStanding,
): Landing | null {
  const owned = new Set(
    rows
      .findLast((row) => !row.atLanding)
      ?.criteria.filter((r) => r.note === OWNED_MEASURE_NOTE)
      .map((r) => r.criterion),
  );
  if (owned.size === 0) return null;
  const { criteria, accepted } = standing();
  const named = new Set(criteria);
  const open = (rows.at(-1)?.criteria ?? []).filter(
    (r) =>
      owned.has(r.criterion) &&
      named.has(r.criterion) &&
      !accepted.has(r.criterion) &&
      r.verdict !== AcceptanceVerdict.Met,
  );
  if (open.length === 0) return null;
  return open.some((r) => r.verdict === AcceptanceVerdict.NotMet)
    ? Landing.TargetNotMet
    : Landing.TargetUnread;
}

/**
 * How one run's landing counts: its batch's (`judgeLanding`), and verified only when no target of its own is
 * open (`decisions/2026-12-05-10db-measures-the-check-at-landing.md`).
 */
export function judgeRunLanding(
  batch: NightReportBatch,
  run: Pick<NightReportRunRows, 'acceptance'>,
  standing: () => RunStanding,
): LandingJudgement {
  const judged = judgeLanding(batch);
  if (judged.landing !== Landing.Verified) return judged;
  return { ...judged, landing: openTarget(run.acceptance, standing) ?? judged.landing };
}

// Titles the loop gives the tasks it files. A task carrying one without a recorded parent is still loop-filed.
const FOLLOW_UP_TITLES = [
  /^Resolve the open findings of "(.*?)"?(?: \(round \d+\))?…?$/s,
  /^Meet the acceptance criteria of (.*?)(?: \(round \d+\))?$/s,
] as const;
// Filed by the loop with no recorded parent: CI and flaky-test fixes, a failed ship check's fix ("Fix the gate:",
// "Fix the pre-check:", "Fix the failing check in"), a conflict's resolution and the calls a run skipped.
const UNLINKED_LOOP_TITLES = [
  /^Fix CI: /,
  /^Fix flaky test file /,
  /^Fix the (gate|pre-check): /,
  /^Fix the failing check in /,
  /^Resolve the conflict with /,
  /^Run what "/,
  /^Resolve the open findings of /,
] as const;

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
      const exact = byTitle.get(`${task.projectId}\n${named}`) ?? [];
      // A title the loop cut at its limit names its source only by the start.
      const candidates = (
        exact.length > 0 || !task.title.endsWith('…')
          ? exact
          : inputs.tasks.filter((t) => t.projectId === task.projectId && t.title.startsWith(named))
      ).filter((t) => t.id !== taskId && t.createdAt <= task.createdAt);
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
