import type { RequiredCheckJobDto } from '@10db/contracts';
import {
  BaseCheckState,
  GhError,
  GhFailure,
  type BaseChecks,
  type BaseJob,
  type BaseStatus,
  type GhCall,
} from '../github';
import { ciFailureCause, ciFailureReason } from './ci-failure-cause';
import { ghCall, type DeliveryContext } from './context';
import type { BaseMatchedJob } from './notices';

// A check not green on the base under the same name need not fail the same way: a required check can
// sum up other jobs, and then fails whichever of them did. So the failed jobs of the two runs, and
// what their logs say, decide whether the base is to blame.

/** The base's checks as they bear on one pull request. */
export interface BaseComparison {
  /** The checks not green on the base, without those it fails another way; null when unread. */
  readonly checks: BaseChecks | null;
  /** The pull request's failing checks that the base fails another way: they are its own. */
  readonly differs: ReadonlySet<string>;
  /** The jobs the base fails as the pull request does. */
  readonly matched: readonly BaseMatchedJob[];
}

type Verdict =
  | { readonly same: true; readonly jobs: readonly BaseMatchedJob[] }
  | { readonly same: false };

export type CompareWithBase = (input: {
  readonly repo: string;
  readonly base: BaseStatus | null;
  /** The pull request's failing required checks. */
  readonly failing: readonly RequiredCheckJobDto[];
  readonly signal: AbortSignal;
}) => Promise<BaseComparison>;

/**
 * Compares a pull request's failing required checks with the base's, job by job. A check's jobs are
 * its own and those that failed in its run and are no required check themselves. The base fails it
 * another way when one of them did not fail there too, or its log names another cause.
 * What can't be told (a check that is no Actions job, a log or a run that can't be read) leaves the
 * match by name. A verdict read from whole logs is kept: a finished job never changes. Throws gh's
 * failure when gh itself is down.
 */
export function createBaseComparison(ctx: DeliveryContext, onWork: () => void): CompareWithBase {
  const known = new Map<string, Verdict>();

  /** `read`'s answer, or null when GitHub refuses this one read. */
  async function readable<T>(read: () => Promise<T>): Promise<T | null> {
    onWork();
    try {
      return await read();
    } catch (error) {
      if (!(error instanceof GhError) || error.kind !== GhFailure.Failed) throw error;
      ctx.logger.warn({ err: error.message }, 'could not compare a failing check with the base');
      return null;
    }
  }

  const failedJobs = (
    repo: string,
    runId: string,
    call: GhCall,
  ): Promise<RequiredCheckJobDto[] | null> =>
    readable(() => ctx.gh.runFailedJobs({ repo, runId }, call));

  async function logOf(repo: string, jobId: string | null, call: GhCall): Promise<string | null> {
    if (jobId === null) return null;
    const log = await readable(() => ctx.gh.jobLog({ repo, jobId }, call));
    return log?.kind === 'ready' ? log.log : null;
  }

  async function verdictOf(
    repo: string,
    check: RequiredCheckJobDto,
    there: BaseJob,
    required: ReadonlySet<string>,
    call: GhCall,
  ): Promise<Verdict> {
    const byName: Verdict = { same: true, jobs: [{ job: check.name, cause: null }] };
    if (check.runId === null || check.jobId === null) return byName;
    const key = `${repo}/${check.jobId}/${there.jobId}`;
    const kept = known.get(key);
    if (kept !== undefined) return kept;
    const mine = await failedJobs(repo, check.runId, call);
    const theirs = await failedJobs(repo, there.runId, call);
    if (mine === null || theirs === null || theirs.length === 0) return byName;
    const own = mine.filter((job) => job.name === check.name);
    const behind = mine.filter((job) => !required.has(job.name));
    const compared = [...behind, ...own];
    if (compared.length === 0) return byName;
    // The check's own job is named only when nothing failed behind it: a job that sums up others
    // says no more than they do.
    const named = new Set((behind.length > 0 ? behind : own).map((job) => job.name));
    const keep = (verdict: Verdict): Verdict => {
      known.set(key, verdict);
      return verdict;
    };
    const pairs = compared.flatMap((job) => {
      const base = theirs.find((other) => other.name === job.name);
      return base === undefined ? [] : [{ job, base }];
    });
    if (pairs.length < compared.length) return keep({ same: false });
    const jobs: BaseMatchedJob[] = [];
    let whole = true;
    for (const { job, base } of pairs) {
      const here = await logOf(repo, job.jobId, call);
      const on = await logOf(repo, base.jobId, call);
      if (here === null || on === null) whole = false;
      else {
        const causes = [ciFailureCause([here]), ciFailureCause([on])];
        if (causes.every((cause) => cause !== null) && causes[0] !== causes[1])
          return keep({ same: false });
      }
      if (named.has(job.name))
        jobs.push({ job: job.name, cause: on === null ? null : ciFailureReason([on]) });
    }
    return whole ? keep({ same: true, jobs }) : { same: true, jobs };
  }

  return async ({ repo, base, failing, signal }) => {
    const differs = new Set<string>();
    const matched = new Map<string, BaseMatchedJob>();
    if (base === null) return { checks: null, differs, matched: [] };
    const checks = new Map(base.checks);
    const required = new Set(failing.map((job) => job.name));
    for (const check of failing) {
      const state = base.checks.get(check.name);
      if (state === undefined) continue;
      const there = base.failedJobs.get(check.name);
      if (there === undefined) {
        // A check only cancelled or still running there is not failing: nothing to name.
        if (state === BaseCheckState.Failing)
          matched.set(check.name, { job: check.name, cause: null });
        continue;
      }
      const verdict = await verdictOf(repo, check, there, required, ghCall(ctx, signal));
      if (verdict.same) for (const job of verdict.jobs) matched.set(job.job, job);
      else {
        differs.add(check.name);
        checks.delete(check.name);
      }
    }
    return { checks, differs, matched: [...matched.values()] };
  };
}
