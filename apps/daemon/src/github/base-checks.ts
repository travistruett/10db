/**
 * What a base branch's checks say, from its newest commits' check runs and its Actions workflow
 * runs. A workflow that cancels its older run when a commit lands says nothing about the older one,
 * and a run still queued may have no check run yet, so check runs alone can't tell either.
 */
import { z } from 'zod';

/**
 * Why a check on a base branch is not green:
 * - `Failing`: its last finished result is a failure.
 * - `Cancelled`: its last run was cancelled, and no newer commit's run replaced it.
 * - `Checking`: a newer run is queued or running, and no green result stands behind it.
 */
export const BaseCheckState = {
  Failing: 'failing',
  Cancelled: 'cancelled',
  Checking: 'checking',
} as const;
export type BaseCheckState = (typeof BaseCheckState)[keyof typeof BaseCheckState];

/** The checks of a base branch that are not green, by name; a green one is absent. */
export type BaseChecks = ReadonlyMap<string, BaseCheckState>;

/** An Actions job and the run it is in. */
export interface BaseJob {
  readonly runId: string;
  readonly jobId: string;
}

export interface BaseStatus {
  readonly checks: BaseChecks;
  /**
   * The job that failed each check not green whose last finished result is a failure, by check name,
   * a newer run still going or not. A check that is no Actions job has none.
   */
  readonly failedJobs: ReadonlyMap<string, BaseJob>;
}

/** `GET /repos/{repo}/commits/{sha}/check-runs`. */
export const CommitCheckRunsView = z.object({
  check_runs: z.array(
    z.object({
      name: z.string(),
      status: z.string(),
      conclusion: z.string().nullable(),
      check_suite: z.object({ id: z.number() }).nullish(),
      details_url: z.string().nullish(),
    }),
  ),
});
export type CommitCheckRun = z.infer<typeof CommitCheckRunsView>['check_runs'][number];

/** `GET /repos/{repo}/actions/runs?branch=<branch>`. */
export const BranchWorkflowRunsView = z.object({
  workflow_runs: z.array(
    z.object({
      workflow_id: z.number(),
      check_suite_id: z.number(),
      event: z.string(),
      head_sha: z.string(),
      run_number: z.number(),
      status: z.string().nullable(),
      conclusion: z.string().nullable(),
    }),
  ),
});
export type BranchWorkflowRun = z.infer<typeof BranchWorkflowRunsView>['workflow_runs'][number];

/** The conclusions of a finished check that say it failed. */
const FAILED_CONCLUSIONS: ReadonlySet<string> = new Set([
  'failure',
  'timed_out',
  'startup_failure',
]);
/** The conclusions that stay a pass inside a run that was cancelled. */
const PASSED_CONCLUSIONS: ReadonlySet<string> = new Set(['success', 'neutral']);

/** What one commit says of one check. Of several runs of it there, the highest rank speaks. */
const Result = { Cancelled: 0, Passed: 1, Pending: 2, Failed: 3 } as const;
type Result = (typeof Result)[keyof typeof Result];

function resultOf(check: CommitCheckRun, run: BranchWorkflowRun | undefined): Result | null {
  if (check.status !== 'completed' || check.conclusion === null) return Result.Pending;
  if (check.conclusion === 'skipped') return null;
  if (PASSED_CONCLUSIONS.has(check.conclusion)) return Result.Passed;
  // A job that sums up the others fails when its run is cancelled under it.
  if (check.conclusion === 'cancelled' || run?.conclusion === 'cancelled') return Result.Cancelled;
  return FAILED_CONCLUSIONS.has(check.conclusion) ? Result.Failed : Result.Passed;
}

/**
 * Judges each check from the newest commit that says something of it. A cancelled run that a newer
 * commit's run of the same workflow replaced says nothing, whatever its jobs concluded. `commits`
 * are the branch's newest, newest first. The replacing run is for the same event: the runs of a
 * branch name include those of a fork's pull request from a branch called the same.
 */
export function judgeBaseChecks(
  commits: readonly { readonly sha: string; readonly checks: readonly CommitCheckRun[] }[],
  runs: readonly BranchWorkflowRun[],
): {
  readonly checks: BaseChecks;
  /** The link of the check run behind each failure `BaseStatus.failedJobs` names. */
  readonly failedLinks: ReadonlyMap<string, string>;
} {
  const bySuite = new Map(runs.map((run) => [run.check_suite_id, run]));
  const runOf = (check: CommitCheckRun) =>
    check.check_suite == null ? undefined : bySuite.get(check.check_suite.id);
  const replaced = (run: BranchWorkflowRun): boolean =>
    run.conclusion === 'cancelled' &&
    runs.some(
      (other) =>
        other.workflow_id === run.workflow_id &&
        other.event === run.event &&
        other.head_sha !== run.head_sha &&
        other.run_number > run.run_number,
    );
  // The workflows that report each check, learnt from every run of it, replaced ones included.
  const workflows = new Map<string, Set<number>>();
  for (const check of commits.flatMap((commit) => commit.checks)) {
    const known = workflows.get(check.name) ?? new Set<number>();
    const run = runOf(check);
    if (run !== undefined) known.add(run.workflow_id);
    workflows.set(check.name, known);
  }
  const perCommit = commits.map(({ sha, checks }) => {
    const results = new Map<string, { readonly result: Result; readonly link: string | null }>();
    const say = (name: string, result: Result, link: string | null = null): void => {
      const said = results.get(name);
      if (said === undefined || result > said.result) results.set(name, { result, link });
    };
    const listed = new Set<string>();
    for (const check of checks) {
      const run = runOf(check);
      if (run !== undefined && replaced(run)) continue;
      listed.add(check.name);
      const result = resultOf(check, run);
      if (result !== null) say(check.name, result, check.details_url ?? null);
    }
    // A run with no check run for a job yet (queued behind another, or waiting on earlier jobs).
    for (const run of runs) {
      if (run.head_sha !== sha || replaced(run)) continue;
      const unfinished = run.status !== 'completed';
      if (!unfinished && run.conclusion !== 'cancelled') continue;
      for (const [name, known] of workflows)
        if (!listed.has(name) && known.has(run.workflow_id))
          say(name, unfinished ? Result.Pending : Result.Cancelled);
    }
    return results;
  });
  const judged = new Map<string, BaseCheckState>();
  const failedLinks = new Map<string, string>();
  for (const name of workflows.keys()) {
    let pending = false;
    let finished: Result | undefined;
    let link: string | null = null;
    for (const results of perCommit) {
      const said = results.get(name);
      if (said?.result === Result.Pending) pending = true;
      else if (said !== undefined) {
        finished = said.result;
        link = said.link;
      }
      if (finished !== undefined) break;
    }
    if (finished === Result.Passed) continue;
    if (finished === Result.Failed && link !== null) failedLinks.set(name, link);
    if (pending) judged.set(name, BaseCheckState.Checking);
    else if (finished === Result.Failed) judged.set(name, BaseCheckState.Failing);
    else if (finished === Result.Cancelled) judged.set(name, BaseCheckState.Cancelled);
  }
  return { checks: judged, failedLinks };
}
