import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import type {
  FailingCheckDto,
  LandingProtection,
  PullRequestChecks,
  RequiredCheckJobDto,
  RequiredChecksState,
} from '@10db/contracts';
import { z } from 'zod';
import {
  INSTALL_PREFIXES_TEXT,
  withDaemonGitConfig,
  withoutGitRepoEnv,
  XCODE_SELECTORS,
} from '../git';
import {
  BranchWorkflowRunsView,
  CommitCheckRunsView,
  judgeBaseChecks,
  type BaseJob,
  type BaseStatus,
  type CommitCheckRun,
} from './base-checks';
import { createConditionalGet } from './conditional-get';
import { classicChecksNeeded, landingProtectionOf } from './landing-rules';
import { RateResource, type RateReading } from './rate-backoff';
import { supersededFailures } from './superseded-checks';
import {
  WATCH_PAGE,
  watchAnswer,
  watchedFields,
  watchQuery,
  type RequiredCheck,
  type WatchedCompare,
} from './watch-query';

/** One `gh` call: in which environment, for how long, and how to stop it. */
export interface GhCall {
  readonly env: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
}

export const GhFailure = {
  NotInstalled: 'not_installed',
  SignedOut: 'signed_out',
  Timeout: 'timeout',
  Aborted: 'aborted',
  /** gh ran but never reached GitHub: no DNS, no route, or a connection refused or timed out. */
  Unreachable: 'unreachable',
  Failed: 'failed',
} as const;
export type GhFailure = (typeof GhFailure)[keyof typeof GhFailure];

/** A `gh` call that did not give an answer; `kind` picks the card text. */
export class GhError extends Error {
  override readonly name = 'GhError';
  readonly kind: GhFailure;
  constructor(kind: GhFailure, message: string) {
    super(message);
    this.kind = kind;
  }
}

export const PrState = { Open: 'OPEN', Closed: 'CLOSED', Merged: 'MERGED' } as const;
export type PrState = (typeof PrState)[keyof typeof PrState];

/**
 * Whether GitHub can merge the pull request into its base as it stands. `UNKNOWN` is GitHub still
 * working it out (right after a push or an Update branch), or an answer 10db does not know.
 */
export const PrMergeable = {
  Mergeable: 'MERGEABLE',
  Conflicting: 'CONFLICTING',
  Unknown: 'UNKNOWN',
} as const;
export type PrMergeable = (typeof PrMergeable)[keyof typeof PrMergeable];

export interface PullRequest {
  readonly url: string;
  readonly state: PrState;
  /** Whether the pull request is a draft; null when gh gives none. */
  readonly isDraft: boolean | null;
  /** The branch it targets; null when gh gives none. */
  readonly baseRef: string | null;
}

export interface MergedPullRequest {
  readonly url: string;
  readonly title: string;
  /** Empty when it has none. */
  readonly body: string;
  readonly mergedAt: string;
}

/** What a pull request's checks add up to: the title row's "3/9". */
export interface CheckCounts {
  readonly passed: number;
  readonly total: number;
  readonly failing: number;
}

/**
 * A pull request's state and checks as GitHub reports them. The checks are `unknown` only when the
 * rollup lists an entry 10db can't read and no other check failed or is still running.
 */

export interface PullRequestStatus {
  readonly url: string;
  readonly state: PrState;
  /** The commit the pull request's branch was at when GitHub last saw it; null when gh gives none. */
  readonly headSha: string | null;
  /** Whether the pull request conflicts with its base, as GitHub last worked it out. */
  readonly mergeable: PrMergeable;
  readonly checks: PullRequestChecks;
  readonly failingChecks: FailingCheckDto[];
  /** How many checks finished without failing, how many exist, and how many failed. */
  readonly counts: CheckCounts;
  /** The name of every check on the head that 10db can read, whatever its state. */
  readonly reported: readonly string[];
  /**
   * Why GitHub will not merge the pull request as it is, from its `mergeStateStatus`: `conflicts` for
   * DIRTY, `behind` for BEHIND, null for anything else (clean, blocked, unknown, a value added later).
   */
  readonly mergeBlocked: MergeBlocked | null;
  /**
   * GitHub's `mergeStateStatus` is BLOCKED and the review is not what it waits for (no review is
   * required, or it is approved): a required check that has not reported is the likely cause. With no
   * check at all on the head (`checks` is `none`) it is how 10db tells a base that requires checks
   * whose runs never started from a base that has no CI.
   */
  readonly blockedOnChecks: boolean;
  /** GitHub holds the merge for a review that is required or changes requested. */
  readonly reviewPending: boolean;
  /** GitHub's `mergeStateStatus` is CLEAN: nothing it knows of stands in the way of merging. */
  readonly mergeClean: boolean;
  /**
   * Whether auto-merge is on for the pull request, as GitHub reports its auto-merge request; null
   * when gh gave no answer, which is never read as on.
   */
  readonly autoMergeOn: boolean | null;
  /** When the last check on the head finished, in epoch milliseconds; null when no check says. */
  readonly checksFinishedAt: number | null;
  /** Whether the pull request is a draft; null when gh gives none. */
  readonly isDraft: boolean | null;
  /** The branch it targets; null when gh gives none. */
  readonly baseRef: string | null;
  /** When it merged, and the commit the merge made on its base; null while it is not merged or gh gives none. */
  readonly mergedAt: string | null;
  readonly mergeSha: string | null;
  /**
   * `checks` and `failingChecks` without the failed runs a later run of the same check passed, for
   * what the builder reads and never for a decision. Absent when nothing is left out: only the shared
   * query's read of an open pull request carries what tells the runs apart.
   */
  readonly report?: Pick<PullRequestStatus, 'checks' | 'failingChecks'>;
  /**
   * The failing checks whose own workflow run is still going (`failuresMidRun`). Absent is none:
   * without that evidence a failure is asked about at once.
   */
  readonly midRun?: readonly FailingCheckDto[];
}

export const MergeBlocked = { Conflicts: 'conflicts', Behind: 'behind' } as const;
export type MergeBlocked = (typeof MergeBlocked)[keyof typeof MergeBlocked];

/**
 * The required checks of a pull request's base, as `gh pr checks --required` reports them: `failing`
 * if any failed, else `cancelled` if any was cancelled (bucket `cancel`: GitHub or a newer push
 * stopped the run, and nothing in it failed), else `pending` if any is running or queued, else
 * `passing`; `none` when GitHub reports no required checks. `failing` lists the failed ones,
 * `cancelled` the cancelled ones (also when a failed one wins), `pending` those still running, and
 * `passed` those that passed, skipped ones left out. A check in none of them is not known to have passed.
 */
export interface RequiredChecks {
  readonly state: RequiredChecksState;
  readonly failing: RequiredCheckJobDto[];
  readonly pending: RequiredCheckJobDto[];
  readonly cancelled: RequiredCheckJobDto[];
  readonly passed?: readonly RequiredCheckJobDto[];
  /** When each check ran, said of a `passing` list only. */
  readonly runs?: readonly RequiredRun[];
}

/** One required check of a passing list, and when it ran in epoch milliseconds. */
export interface RequiredRun {
  readonly name: string;
  readonly skipped: boolean;
  /** Null when GitHub says none, as it does for a commit status. */
  readonly startedAt: number | null;
  readonly completedAt: number | null;
}

/**
 * What a followed pull request's repository query says of it: `status` is null when GitHub has none
 * there, `required` is null when it is neither open nor merged, `queued` when it is not open, and either
 * when that part could not be read. A merged pull request's required checks are those of the head that merged.
 */
export type WatchedPullRequest =
  | {
      readonly status: PullRequestStatus | null;
      readonly required: RequiredChecks | null;
      readonly queued: boolean | null;
      /** The commits its base has that its head lacks; null when the read can't say. */
      readonly behindBy: number | null;
    }
  | { readonly error: GhError };

/** What GitHub answered an update-branch request with. */
export type UpdateBranchResult =
  | { readonly kind: 'accepted' }
  /** Nothing to merge in. */
  | { readonly kind: 'up_to_date' }
  | { readonly kind: 'conflict' }
  /** The head is no longer the one the request named. */
  | { readonly kind: 'head_moved' }
  | { readonly kind: 'refused'; readonly reason: string };

/** A failed job's log: `not_yet` while its run is still in progress, which is no error. */
export type JobLog =
  | { readonly kind: 'ready'; readonly log: string }
  | { readonly kind: 'not_yet' };

/** The host integration (batch delivery spec §7): everything 10db asks GitHub, through the gh CLI. */
export interface Gh {
  authStatus(call: GhCall): Promise<void>;
  /** The signed-in login, or null when gh is signed out. Throws on anything else (no network, a timeout). */
  authLogin(call: GhCall): Promise<string | null>;
  /**
   * The signed-in account's no-reply commit address, `<id>+<login>@users.noreply.github.com`, which a
   * push GitHub's email privacy guards accepts. Throws a GhError when it can't be read.
   */
  noreplyEmail(call: GhCall): Promise<string>;
  prView(
    input: { readonly repo: string; readonly ref: string },
    call: GhCall,
  ): Promise<PullRequest | null>;
  /** The pull request's body, or null when GitHub has no pull request there. */
  prBody(
    input: { readonly repo: string; readonly ref: string },
    call: GhCall,
  ): Promise<string | null>;
  /**
   * The pull requests merged into `base` among the 50 closed ones updated last, newest update first.
   * A conditional read: an unchanged list costs nothing of the rate limit. Throws a GhError when the
   * call fails.
   */
  mergedPullRequests(
    input: { readonly repo: string; readonly base: string },
    call: GhCall,
  ): Promise<readonly MergedPullRequest[]>;
  /**
   * The pull request's state and checks, or null when GitHub has none there for this account: none
   * at that number, or its repository is gone or closed to the account.
   */
  prStatus(
    input: { readonly repo: string; readonly ref: string },
    call: GhCall,
  ): Promise<PullRequestStatus | null>;
  /**
   * The pull request's required checks. Throws a GhError, never answers `none`, for any failure of
   * the call itself: no network, signed out, a server error.
   */
  prRequiredChecks(
    input: { readonly repo: string; readonly url: string },
    call: GhCall,
  ): Promise<RequiredChecks>;
  /**
   * Every check of the pull request, required or not, read and sorted as `prRequiredChecks` reads the
   * required ones: `none` when GitHub reports no check on its head.
   */
  prChecks(
    input: { readonly repo: string; readonly url: string },
    call: GhCall,
  ): Promise<RequiredChecks>;
  /**
   * The state, required checks and queue place of pull requests of one repository, by URL, read in one
   * query. Throws a GhError when the query itself fails; a pull request GitHub answers with an error
   * of its own carries it.
   */
  watchPullRequests(
    input: {
      readonly repo: string;
      readonly urls: readonly string[];
      /** By URL, the base and branch to measure how far behind its base a pull request is. */
      readonly compares?: ReadonlyMap<string, WatchedCompare>;
    },
    call: GhCall,
  ): Promise<ReadonlyMap<string, WatchedPullRequest>>;
  /** What is left of the account's REST and GraphQL limits; reading them costs nothing. */
  rateLimits(call: GhCall): Promise<readonly RateReading[]>;
  /**
   * The log of the failed steps of an Actions job (`jobId` is a number as text), or `not_yet` while its
   * run is in progress. Throws a GhError for anything else, such as a log GitHub no longer keeps.
   */
  jobLog(input: { readonly repo: string; readonly jobId: string }, call: GhCall): Promise<JobLog>;
  /**
   * The jobs of an Actions run (`runId` is a number as text) that ended failed or timed out, with
   * their ids: what an aggregate required check (one job that only reports the others) failed for.
   * Throws a GhError for any failure of the call.
   */
  runFailedJobs(
    input: { readonly repo: string; readonly runId: string },
    call: GhCall,
  ): Promise<RequiredCheckJobDto[]>;
  /** Reruns the failed jobs of an Actions run. Throws a GhError with GitHub's reason when it refuses. */
  rerunFailed(
    input: { readonly repo: string; readonly runId: string },
    call: GhCall,
  ): Promise<void>;
  /**
   * Whether GitHub cancelled the Actions job (`jobId` is a number as text) because no hosted runner
   * picked it up: the job is cancelled with no runner and no steps, and its check run's annotation says
   * "The job was not acquired by Runner of type hosted even after multiple attempts". A job that had a
   * runner or ran a step, and one a person cancelled (no such annotation), answer false. Throws a
   * GhError for any failure of the calls themselves.
   */
  jobHadNoRunner(
    input: { readonly repo: string; readonly jobId: string },
    call: GhCall,
  ): Promise<boolean>;
  /**
   * Whether GitHub would not start the Actions job (`jobId` is a number as text) over billing: the job
   * ended in `failure` with no runner and no step, and its check run's annotation says recent account
   * payments failed or the spending limit needs to be increased. Throws a GhError for any failure of
   * the calls themselves.
   */
  jobRefusedForBilling(
    input: { readonly repo: string; readonly jobId: string },
    call: GhCall,
  ): Promise<boolean>;
  /**
   * The checks of `branch` that are not green and the jobs that failed them, judged from its latest
   * few commits (`base-checks.ts`). Throws a GhError when a call fails.
   */
  baseChecks(
    input: { readonly repo: string; readonly branch: string },
    call: GhCall,
  ): Promise<BaseStatus>;
  /**
   * The status check contexts `branch` requires before a pull request into it merges: those of every
   * ruleset rule on it and of its classic branch protection, read as anyone who can read the
   * repository may. Throws a GhError when a call fails.
   */
  baseRequiredContexts(
    input: { readonly repo: string; readonly branch: string },
    call: GhCall,
  ): Promise<ReadonlySet<string>>;
  /**
   * How `branch` makes pull requests land, read from its rulesets and classic protection: a merge
   * queue, up-to-date branches required, or neither. A read GitHub refuses (a plan without rulesets, a
   * token that can't see them) makes it `unknown`; it never throws for one.
   */
  baseLandingRules(
    input: { readonly repo: string; readonly branch: string },
    call: GhCall,
  ): Promise<LandingProtection>;
  /**
   * Merges the base into the pull request's branch (GitHub's update-branch, never a rebase), only
   * while its head is `expectedHeadSha`. Throws a GhError when the call itself fails.
   */
  prUpdateBranch(
    input: {
      readonly repo: string;
      readonly number: number;
      readonly expectedHeadSha: string;
    },
    call: GhCall,
  ): Promise<UpdateBranchResult>;
  /** The branches the pull request merges from and into, or null when GitHub has no such pull request. */
  prBranches(
    input: { readonly repo: string; readonly ref: string },
    call: GhCall,
  ): Promise<{ readonly head: string; readonly base: string } | null>;
  prCreate(
    input: {
      readonly repo: string;
      readonly base: string;
      readonly head: string;
      readonly title: string;
      readonly bodyFile: string;
      /** Opens it as a draft, as a Workbench pass's pull request opens before the pass closes. */
      readonly draft?: boolean;
    },
    call: GhCall,
  ): Promise<string>;
  /** Marks a draft pull request ready for review. Throws a GhError with GitHub's reason when it refuses. */
  prReady(input: { readonly repo: string; readonly url: string }, call: GhCall): Promise<void>;
  /** Closes the pull request without merging it. Throws a GhError with GitHub's reason when it refuses. */
  closePullRequest(
    input: { readonly repo: string; readonly url: string },
    call: GhCall,
  ): Promise<void>;
  /**
   * Moves the pull request onto another base branch, as a stacked pass's does once the pass it was
   * based on merges (D24). Throws a GhError with GitHub's reason when it refuses.
   */
  prEditBase(
    input: { readonly repo: string; readonly url: string; readonly base: string },
    call: GhCall,
  ): Promise<void>;
  /**
   * Rewrites the pull request's body from a file, as a Workbench pass's does once its gate has run.
   * Throws a GhError with GitHub's reason when it refuses.
   */
  prEditBody(
    input: { readonly repo: string; readonly url: string; readonly bodyFile: string },
    call: GhCall,
  ): Promise<void>;
  /**
   * Whether the open pull request waits in its base's merge queue. A push to its branch takes it out
   * of the queue, so 10db pushes nothing to one that does. Throws a GhError, never answers `false`,
   * for any failure of the call itself or an answer without the field, so an unread queue is never
   * taken for an empty one. (gh's `pr view --json` has no merge queue field, so this is a GraphQL read.)
   */
  prInMergeQueue(
    input: { readonly repo: string; readonly url: string },
    call: GhCall,
  ): Promise<boolean>;
  /** Whether the repository lets a pull request merge by itself once its required checks pass. */
  repoAllowsAutoMerge(repo: string, call: GhCall): Promise<boolean>;
  /**
   * Turns on squash auto-merge for the pull request: GitHub merges it once its required checks
   * pass. Throws a GhError when GitHub refuses, with its reason, such as a pull request that has
   * nothing left to wait for.
   */
  prAutoMerge(input: { readonly repo: string; readonly url: string }, call: GhCall): Promise<void>;
  /**
   * Turns auto-merge off for the pull request, so a push to its branch can never be merged by GitHub on
   * its own. Auto-merge not being on already is success. Throws a GhError with GitHub's reason for any
   * other failure.
   */
  prDisableAutoMerge(
    input: { readonly repo: string; readonly url: string },
    call: GhCall,
  ): Promise<void>;
  /**
   * Squash-merges the pull request now, for one with nothing to wait for, and only if its branch is
   * still at `headSha`, the commit the caller read and checked. Throws a GhError when GitHub refuses,
   * with its reason, such as a conflict or a branch rule; `refusedForMovedHead` tells the refusal for a
   * branch that moved from the others.
   */
  prMerge(
    input: { readonly repo: string; readonly url: string; readonly headSha: string },
    call: GhCall,
  ): Promise<void>;
}

/**
 * GitHub's answer to a merge pinned with `--match-head-commit` when the branch is no longer at that
 * commit: `Head branch was modified. Review and try the merge again.`
 */
const HEAD_MOVED = /head branch was modified|head (?:commit|sha) (?:did not|didn't) match/i;

/** Whether the error is GitHub refusing a merge because the branch moved off the commit it was pinned to. */
export function refusedForMovedHead(error: unknown): boolean {
  return error instanceof GhError && HEAD_MOVED.test(error.message);
}

export interface GhOutput {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs gh. Throws GhError for not installed, timeout and abort; returns any exit code otherwise. */
export type GhExec = (args: readonly string[], call: GhCall) => Promise<GhOutput>;

/** gh's documented exit code for "authentication required". */
const AUTH_REQUIRED_EXIT = 4;
const NO_PR = /no pull requests found/i;
/**
 * GitHub's own answer that a pull request named by URL or number isn't there for this account: gh
 * looks it up by number and prints the GraphQL error as it came, `GraphQL: Could not resolve to a
 * PullRequest with the number of 8. (repository.pullRequest)`, or `... to a Repository with the name
 * 'owner/name'. (repository)` when the repository is gone or closed to the account.
 */
const PR_NOT_FOUND = /could not resolve to a (pullrequest|repository)\b/i;
const SIGNED_OUT = /gh auth login|not logged in|HTTP 401|Bad credentials/i;
/** What GitHub says when asked to turn off auto-merge that was never on: nothing to do. */
const AUTO_MERGE_NOT_ENABLED = /auto.?merge is not enabled/i;
/**
 * gh's words when it never reached GitHub: its own line for a DNS failure, or the network error Go
 * gave it (`dial tcp ...: i/o timeout`, `connection refused`, a TLS handshake that timed out, a
 * certificate a proxy or captive portal swapped in, a connection cut off with `EOF`).
 */
const UNREACHABLE =
  /error connecting to|check your internet connection|dial (tcp|udp)|i\/o timeout|connection (refused|reset)|network is unreachable|no route to host|no such host|tls handshake timeout|client\.timeout exceeded|tls: failed to verify certificate|x509:|\bEOF\s*$/i;
const MAX_OUTPUT = 4 * 1024 * 1024;
/** Prompts are off whatever the environment says: nobody can answer one. */
const NO_PROMPTS = {
  GH_PROMPT_DISABLED: '1',
  GH_NO_UPDATE_NOTIFIER: '1',
  GIT_TERMINAL_PROMPT: '0',
} as const;

/** The binaries a `gh` call runs, as the daemon resolved them at startup. */
export interface GhTools {
  /** The gh to run, from a fixed install prefix; null when none is installed there. */
  readonly gh: string | null;
  /** The git the daemon runs, whose directory leads gh's PATH. */
  readonly git: string;
}

/** What a builder does about a signed-out gh: the card in Settings runs the login, no terminal. */
export const SIGN_IN_IN_SETTINGS = 'Sign in to GitHub in Settings › Integrations.';

const notInstalled = (): GhError =>
  new GhError(
    GhFailure.NotInstalled,
    `10db found no gh in ${INSTALL_PREFIXES_TEXT}. Install the GitHub CLI (brew install gh). ${SIGN_IN_IN_SETTINGS}`,
  );

/**
 * The environment every gh the daemon runs gets: the login environment without a hook's `GIT_DIR` or
 * anything that steers Xcode's shim, prompts off, the daemon's own git first on PATH and its own git
 * config.
 */
export function ghEnvironment(
  tools: Pick<GhTools, 'git'>,
  login: Readonly<Record<string, string>>,
): Record<string, string> {
  const given = Object.fromEntries(
    Object.entries(withoutGitRepoEnv(login)).filter(([name]) => !XCODE_SELECTORS.includes(name)),
  );
  const loginPath = given['PATH'];
  return withDaemonGitConfig({
    ...given,
    ...NO_PROMPTS,
    PATH: loginPath ? `${dirname(tools.git)}${delimiter}${loginPath}` : dirname(tools.git),
  });
}

/**
 * Runs `tools.gh` in an empty directory of its own, so it finds no repository and runs no git in a
 * checkout; every call names its repository with `-R`. Any git it does run is the daemon's own, first
 * on its PATH, with the daemon's own config, no hook's `GIT_DIR` and nothing that steers Xcode's shim.
 */
export function createSystemGhExec(tools: GhTools): GhExec {
  return (args, call) =>
    new Promise((resolve, reject) => {
      const { gh } = tools;
      if (gh === null) {
        reject(notInstalled());
        return;
      }
      const cwd = mkdtempSync(join(tmpdir(), '10db-gh-'));
      const done = (): void => {
        // oxlint-disable-next-line 10db/no-sync-tree-removal -- an empty directory gh ran in and wrote nothing to
        rmSync(cwd, { recursive: true, force: true });
      };
      const env = ghEnvironment(tools, call.env);
      execFile(
        gh,
        [...args],
        {
          cwd,
          env,
          timeout: call.timeoutMs,
          killSignal: 'SIGKILL',
          maxBuffer: MAX_OUTPUT,
          encoding: 'utf8',
          ...(call.signal ? { signal: call.signal } : {}),
        },
        (error, stdout, stderr) => {
          done();
          if (!error) {
            resolve({ exitCode: 0, stdout, stderr });
            return;
          }
          if (call.signal?.aborted) {
            reject(new GhError(GhFailure.Aborted, 'gh was stopped'));
            return;
          }
          // Removed since startup, as an uninstall does.
          if (error.code === 'ENOENT') {
            reject(notInstalled());
            return;
          }
          // Node kills a child whose output passes maxBuffer, so this comes before `killed`.
          if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
            reject(
              new GhError(
                GhFailure.Failed,
                `gh ${args.slice(0, 2).join(' ')} printed more than ${String(MAX_OUTPUT / 1024 / 1024)} MB, so 10db stopped it`,
              ),
            );
            return;
          }
          if (error.killed) {
            reject(
              new GhError(
                GhFailure.Timeout,
                `gh ${args.slice(0, 2).join(' ')} gave no answer within ${String(Math.round(call.timeoutMs / 1000))} s`,
              ),
            );
            return;
          }
          resolve({ exitCode: typeof error.code === 'number' ? error.code : 1, stdout, stderr });
        },
      );
    });
}

/** A field gh may leave out or print empty reads as null. */
const nullIfAbsent = <T>(value: T | null | undefined): T | null =>
  value === undefined || value === null || value === '' ? null : value;

const PrView = z.object({
  url: z.url(),
  state: z.enum(PrState),
  isDraft: z.boolean().nullish().transform(nullIfAbsent),
  baseRefName: z.string().nullish().transform(nullIfAbsent),
});
/** `GET /repos/{repo}/pulls?state=closed`: a closed pull request that never merged has no `merged_at`. */
const ClosedPulls = z.array(
  z.object({
    html_url: z.url(),
    title: z.string(),
    body: z.string().nullable(),
    merged_at: z.string().nullable(),
  }),
);
/** A page of them: each carries both repositories whole, so more would near the output limit. */
const CLOSED_PULLS_READ = 50;
/** The repository's REST answer; `gh repo view --json` has no auto-merge field in every gh. */
const RepoSettings = z.object({ allow_auto_merge: z.boolean() });

/** `GET /repos/{repo}/actions/jobs/{id}`: the fields that say a job never had a runner. */
const ActionsJobView = z.object({
  conclusion: z.string().nullable(),
  runner_id: z.number().nullable().optional(),
  runner_name: z.string().nullable().optional(),
  steps: z.array(z.unknown()).optional(),
});
/** `GET /repos/{repo}/check-runs/{id}/annotations`. */
const AnnotationsView = z.array(z.object({ message: z.string().nullable().optional() }));
/** GitHub's annotation on a job that no hosted runner picked up before it cancelled the job. */
const NOT_ACQUIRED = /was not acquired by runner of type hosted/i;
/** GitHub's annotation on a job it would not start over a failed payment or a spending limit. */
const REFUSED_FOR_BILLING =
  /recent account payments have failed or your spending limit needs to be increased/i;

/** `gh run view <id> --json jobs`: the run's jobs and how each ended. */
const RunJobsView = z.object({
  jobs: z.array(
    z.object({
      databaseId: z.number(),
      name: z.string(),
      conclusion: z.string().nullish(),
      url: z.string().nullish(),
    }),
  ),
});
/** The conclusions of a job that failed, as `gh run view --json jobs` writes them. */
const FAILED_JOB_CONCLUSIONS = new Set(['failure', 'timed_out', 'startup_failure']);

/** `GET /repos/{repo}/rules/branches/{branch}`: the ruleset rules on a branch; only required checks are read. */
const BranchRulesView = z.array(
  z.looseObject({
    type: z.string(),
    parameters: z
      .looseObject({
        required_status_checks: z.array(z.looseObject({ context: z.string() })).optional(),
      })
      .nullish(),
  }),
);
/** `GET /repos/{repo}/branches/{branch}`: its classic protection's required checks, which any reader sees. */
const BranchProtectionView = z.looseObject({
  protection: z
    .looseObject({
      required_status_checks: z
        .looseObject({
          contexts: z.array(z.string()).nullish(),
          checks: z.array(z.looseObject({ context: z.string() })).nullish(),
        })
        .nullish(),
    })
    .nullish(),
});

/** `GET /repos/{repo}/commits?sha=<branch>`: the newest commits of a branch. */
const BranchCommitsView = z.array(z.object({ sha: z.string() }));
/** How many of a branch's newest commits are read for a check's last finished result. */
const BASE_COMMITS_READ = 5;

/** The merge queue read: `isInMergeQueue` is the pull request's own field in GitHub's GraphQL schema. */
const MergeQueueView = z.object({
  data: z.object({
    repository: z.object({ pullRequest: z.object({ isInMergeQueue: z.boolean() }) }),
  }),
});
const MERGE_QUEUE_QUERY =
  'query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { isInMergeQueue } } }';

/**
 * A pull request URL in `repo` (`owner/name`), on any GitHub host: https and
 * `/<owner>/<name>/pull/<number>`. GitHub compares owner and name without case.
 */
function prUrlIn(repo: string) {
  return z.url({ protocol: /^https$/ }).refine((url) => {
    // zod runs a refinement even when the URL check failed.
    if (!URL.canParse(url)) return false;
    const path = /^\/([^/]+\/[^/]+)\/pull\/\d+$/.exec(new URL(url).pathname);
    return path?.[1]?.toLowerCase() === repo.toLowerCase();
  });
}

/**
 * One entry of gh's `statusCheckRollup`: a check run (GitHub Actions and apps) or a commit status.
 * Values are plain strings, so a state GitHub adds later reads as "not failing" rather than breaking the read.
 */
const CheckRunItem = z.object({
  __typename: z.literal('CheckRun'),
  name: z.string(),
  status: z.string(),
  conclusion: z.string().nullish(),
  detailsUrl: z.string().nullish(),
  completedAt: z.string().nullish(),
});
const StatusContextItem = z.object({
  __typename: z.literal('StatusContext'),
  context: z.string(),
  state: z.string(),
  targetUrl: z.string().nullish(),
  startedAt: z.string().nullish(),
});
const CheckRollupItem = z.discriminatedUnion('__typename', [CheckRunItem, StatusContextItem]);
export type CheckRollupItem = z.infer<typeof CheckRollupItem>;

/**
 * A rollup entry 10db can't read: a kind GitHub adds later, or a known kind missing a field. It
 * stands for a check whose outcome 10db doesn't know.
 */
export const UNREADABLE_CHECK = { __typename: 'Unreadable' } as const;
export type CheckRollupEntry = CheckRollupItem | typeof UNREADABLE_CHECK;

/** Reads one rollup entry on its own, so an entry 10db can't read leaves the rest of the read standing. */
function rollupEntry(raw: unknown): CheckRollupEntry {
  const item = CheckRollupItem.safeParse(raw);
  return item.success ? item.data : UNREADABLE_CHECK;
}

/** An Actions id in a call: digits only, so it can never be read as a gh flag. */
const ACTIONS_ID = /^\d{1,20}$/;
const ACTIONS_PATH = /^\/[^/]+\/[^/]+\/actions\/runs\/(\d+)(?:\/jobs?\/(\d+))?\/?$/;

/**
 * The Actions run and job a check link names: `https://github.com/<owner>/<repo>/actions/runs/<R>/job/<J>`
 * gives both, a link to the run gives only the run, and anything else (a commit status from another CI,
 * a link that is not https, no link) gives neither.
 */
export function jobIdsOfLink(link: string | null | undefined): {
  runId: string | null;
  jobId: string | null;
} {
  const none = { runId: null, jobId: null };
  if (link === null || link === undefined || httpsOrNull(link) === null) return none;
  const match = ACTIONS_PATH.exec(new URL(link).pathname);
  if (!match) return none;
  return { runId: match[1] ?? null, jobId: match[2] ?? null };
}

const MERGE_BLOCKED: Readonly<Record<string, MergeBlocked>> = {
  DIRTY: MergeBlocked.Conflicts,
  BEHIND: MergeBlocked.Behind,
};

const PrStatusView = z.object({
  url: z.url(),
  state: z.enum(PrState),
  headRefOid: z.string().nullish().transform(nullIfAbsent),
  mergeable: z.enum(PrMergeable).catch(PrMergeable.Unknown),
  statusCheckRollup: z.array(z.unknown().transform(rollupEntry)).nullish(),
  mergeStateStatus: z.string().nullish(),
  reviewDecision: z.string().nullish(),
  isDraft: z.boolean().nullish().transform(nullIfAbsent),
  baseRefName: z.string().nullish().transform(nullIfAbsent),
  /** When it merged; a value that is not an ISO time reads as none, so the landing waits for a clear one. */
  mergedAt: z.iso.datetime().nullish().catch(null).transform(nullIfAbsent),
  mergeCommit: z
    .object({ oid: z.string() })
    .nullish()
    .transform((commit) => commit?.oid ?? null),
  /**
   * GitHub's auto-merge request: an object while auto-merge is on, null while it is off. A read
   * without the field (an older gh) leaves it unknown, which never counts as on.
   */
  autoMergeRequest: z
    .unknown()
    .transform((request): boolean | null => (request === undefined ? null : request !== null)),
});

/**
 * When the last of the rollup's checks finished, in epoch milliseconds: a check run's `completedAt`,
 * or a commit status's `startedAt`. Null when no entry says (no checks, or none with a readable time).
 */
export function lastCheckFinishedAt(rollup: readonly CheckRollupEntry[]): number | null {
  let latest: number | null = null;
  for (const item of rollup) {
    const at =
      item.__typename === 'CheckRun'
        ? item.completedAt
        : item.__typename === 'StatusContext'
          ? item.startedAt
          : null;
    const ms = at === null || at === undefined ? Number.NaN : Date.parse(at);
    if (!Number.isNaN(ms) && (latest === null || ms > latest)) latest = ms;
  }
  return latest;
}

/** Review decisions that make a BLOCKED pull request wait for a person, not for a check. */
const REVIEW_PENDING = new Set(['REVIEW_REQUIRED', 'CHANGES_REQUESTED']);

/** One entry of `gh pr checks --json …`, as `prRequiredChecks` asks for it. */
const RequiredCheckItem = z.object({
  name: z.string(),
  bucket: z.string(),
  link: z.string().nullish(),
  description: z.string().nullish(),
  startedAt: z.string().nullish(),
  completedAt: z.string().nullish(),
});
const RequiredChecksView = z.array(RequiredCheckItem);

/** A check's time in epoch milliseconds; null for none, which gh prints as the year 1. */
function checkTime(at: string | null | undefined): number | null {
  const ms = Date.parse(at ?? '');
  return ms > 0 ? ms : null;
}

const FAILING_CONCLUSIONS = new Set(['FAILURE', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE']);
const FAILING_STATES = new Set(['FAILURE', 'ERROR']);
const PENDING_STATES = new Set(['PENDING', 'EXPECTED']);

/** Only an https link is kept: it ends up in a card and a button. */
function httpsOrNull(url: string | null | undefined): string | null {
  return url?.startsWith('https://') && URL.canParse(url) ? url : null;
}

/**
 * What a rollup says: failing if any check failed (failing wins), pending if any is still going or
 * expected, unknown if an entry 10db can't read is left, none for an empty rollup, else passing.
 * Cancelled, skipped, neutral and stale runs don't fail.
 */
export function summariseChecks(rollup: readonly CheckRollupEntry[]): {
  checks: PullRequestChecks;
  failingChecks: FailingCheckDto[];
  counts: CheckCounts;
  reported: string[];
} {
  const failingChecks: FailingCheckDto[] = [];
  let pending = false;
  let unreadable = false;
  let passed = 0;
  for (const item of rollup) {
    switch (item.__typename) {
      case 'CheckRun':
        if (item.status !== 'COMPLETED') pending = true;
        else if (FAILING_CONCLUSIONS.has(item.conclusion ?? ''))
          failingChecks.push({ name: item.name, url: httpsOrNull(item.detailsUrl) });
        else passed += 1;
        break;
      case 'StatusContext':
        if (FAILING_STATES.has(item.state))
          failingChecks.push({ name: item.context, url: httpsOrNull(item.targetUrl) });
        else if (PENDING_STATES.has(item.state)) pending = true;
        else passed += 1;
        break;
      case 'Unreadable':
        unreadable = true;
        break;
    }
  }
  // An entry 10db can't read is neither passed nor running, so counting it would wait on it forever.
  const readable = rollup.filter((item) => item.__typename !== 'Unreadable').length;
  const counts = { passed, total: readable, failing: failingChecks.length };
  const reported = rollup.flatMap((item) =>
    item.__typename === 'CheckRun'
      ? [item.name]
      : item.__typename === 'StatusContext'
        ? [item.context]
        : [],
  );
  const read = { failingChecks, counts, reported };
  if (failingChecks.length > 0) return { checks: 'failing', ...read };
  if (pending) return { checks: 'pending', ...read };
  if (unreadable) return { checks: 'unknown', ...read };
  return { checks: rollup.length === 0 ? 'none' : 'passing', ...read };
}

/**
 * Statuses of a job that will report with nobody acting. `WAITING` is left out: it can wait on a
 * person's approval of a deployment.
 */
const AT_WORK = new Set(['REQUESTED', 'QUEUED', 'PENDING', 'IN_PROGRESS']);

/** The repository a link is in, host included; GitHub compares owner and name without case. */
function repositoryOf(link: string): string {
  const { host, pathname } = new URL(link);
  return `${host}/${pathname.split('/').slice(1, 3).join('/')}`.toLowerCase();
}

/**
 * The checks whose link is of one of these Actions runs in the pull request's repository. A link to
 * anywhere else, or one that names no run, is of none of them.
 */
export function checksOfRuns(
  checks: readonly FailingCheckDto[],
  prUrl: string,
  runs: ReadonlySet<string>,
): FailingCheckDto[] {
  const repository = repositoryOf(prUrl);
  return checks.filter(({ url }) => {
    const { runId } = jobIdsOfLink(url);
    return url !== null && runId !== null && runs.has(runId) && repositoryOf(url) === repository;
  });
}

/**
 * The failed Actions jobs of a head whose own workflow run still has a job at work, so the run has
 * not given its result. Only a link into the pull request's repository says which run a job is of.
 */
export function failuresMidRun(
  rollup: readonly CheckRollupEntry[],
  prUrl: string,
): FailingCheckDto[] {
  const repository = repositoryOf(prUrl);
  const jobs = rollup.flatMap((item) => {
    if (item.__typename !== 'CheckRun') return [];
    const url = httpsOrNull(item.detailsUrl);
    const { runId } = jobIdsOfLink(url);
    if (url === null || runId === null || repositoryOf(url) !== repository) return [];
    return [{ item, url, runId }];
  });
  const running = new Set(jobs.flatMap((j) => (AT_WORK.has(j.item.status) ? [j.runId] : [])));
  return jobs.flatMap(({ item, url, runId }) =>
    item.status === 'COMPLETED' &&
    FAILING_CONCLUSIONS.has(item.conclusion ?? '') &&
    running.has(runId)
      ? [{ name: item.name, url }]
      : [],
  );
}

/**
 * The class of a gh call that exited non-zero: signed out, never reached GitHub, or an error GitHub
 * answered with. Callers outside this module throw it so the reason survives to the builder.
 */
export { failure as ghFailureOf };
/** GitHub's words when a limit is spent: a 403 or 429 that is no refusal of the request itself. */
const RATE_LIMITED = /rate limit/i;

function failure(args: readonly string[], out: GhOutput): GhError {
  if (out.exitCode === AUTH_REQUIRED_EXIT || SIGNED_OUT.test(out.stderr))
    return new GhError(GhFailure.SignedOut, `gh is not signed in. ${SIGN_IN_IN_SETTINGS}`);
  return new GhError(
    UNREACHABLE.test(out.stderr) ? GhFailure.Unreachable : GhFailure.Failed,
    `gh ${args.slice(0, 2).join(' ')} failed (exit ${String(out.exitCode)}): ${out.stderr.trim().slice(0, 500)}`,
  );
}

/**
 * gh's exit codes for `gh pr checks` with a list: its help says 0 all passed, 1 one failed and 8 one
 * pending, but with `--json` gh 2.83.2 exits 0 for pending, failing and cancelled lists too (spike
 * 15). The list decides either way.
 */
const CHECKS_EXITS = new Set([0, 1, 8]);
const CHECK_FIELDS = 'name,state,bucket,link,workflow,description,startedAt,completedAt';
/**
 * gh's two messages of none, matched against the whole of stderr. "no checks reported on the '<branch>'
 * branch" comes when the head commit has no checks at all, which gh says before it filters to
 * `--required`: a base with no CI, or a pull request pushed before GitHub lists its runs. "no required
 * checks reported …" comes when checks exist and none is required. Both are in gh 2.83.2's binary.
 */
const NO_CHECKS = /^no (?:required )?checks reported on the '.*' branch$/i;
/** gh's `job <id> is still in progress; logs will be available when it is complete` (or `run <id> …`). */
const RUN_IN_PROGRESS =
  /^(?:job|run) \d+ is still in progress; logs will be available when it is complete$/i;

/**
 * Reads what `gh pr checks --required --json …` printed, from its exit code and both streams together.
 * With a list on stdout (and exit 0, 1 or 8, gh's codes for passed, failed and pending) the list decides.
 * gh's message of none ("no checks reported …" or "no required checks reported …") as the whole of
 * stderr, with exit 1 and nothing on stdout, is `none`; nothing else is. Any other failure, a network or
 * auth error with the same exit code included, throws a GhError, so it is never read as `none`.
 */
function parseRequiredChecks(args: readonly string[], out: GhOutput): RequiredChecks {
  const empty = out.stdout.trim() === '';
  if (CHECKS_EXITS.has(out.exitCode) && !empty)
    return requiredChecksOf(args, parseOutput(RequiredChecksView, args, out.stdout));
  if (out.exitCode === 1 && empty && NO_CHECKS.test(out.stderr.trim()))
    return requiredChecksOf(args, []);
  throw failure(args, out);
}

function requiredChecksOf(
  args: readonly string[],
  items: z.output<typeof RequiredChecksView>,
): RequiredChecks {
  const failing: RequiredCheckJobDto[] = [];
  const pending: RequiredCheckJobDto[] = [];
  const cancelled: RequiredCheckJobDto[] = [];
  const passed: RequiredCheckJobDto[] = [];
  for (const item of items) {
    const link = httpsOrNull(item.link);
    const job: RequiredCheckJobDto = {
      name: item.name,
      link,
      ...jobIdsOfLink(link),
      // gh prints "" for a check with no description.
      description: nullIfAbsent(item.description),
    };
    switch (item.bucket) {
      case 'pass':
        passed.push(job);
        break;
      case 'skipping':
        break;
      case 'fail':
        failing.push(job);
        break;
      case 'pending':
        pending.push(job);
        break;
      case 'cancel':
        cancelled.push(job);
        break;
      default:
        throw new GhError(
          GhFailure.Failed,
          `gh ${args.slice(0, 2).join(' ')} printed a check bucket 10db doesn't know: ${item.bucket.slice(0, 40)}`,
        );
    }
  }
  const lists = { failing, pending, cancelled, passed };
  if (failing.length > 0) return { state: 'failing', ...lists };
  // A cancelled check wins over a running one: the pull request cannot merge until it runs again.
  if (cancelled.length > 0) return { state: 'cancelled', ...lists };
  if (pending.length > 0) return { state: 'pending', ...lists };
  if (items.length === 0) return { state: 'none', ...lists };
  const runs = items.map((item) => ({
    name: item.name,
    skipped: item.bucket === 'skipping',
    startedAt: checkTime(item.startedAt),
    completedAt: checkTime(item.completedAt),
  }));
  return { state: 'passing', ...lists, runs };
}

/**
 * The canceled required runs a passing check of the same name hides, when the whole read confirms
 * GitHub blocks the pull request on them: open, mergeable, auto-merge on, in no queue, no review
 * waited for, every check passing. Each is a run of this repository's Actions with a job to retry,
 * and none is a job of a run that a passing job of its name belongs to. Else none.
 */
function retainedCancellations(
  status: PullRequestStatus,
  queued: boolean,
  base: RequiredChecks,
  hidden: readonly RequiredCheck[],
): readonly RequiredCheck[] {
  const confirmed =
    status.state === PrState.Open &&
    status.blockedOnChecks &&
    !status.reviewPending &&
    status.autoMergeOn === true &&
    status.mergeable === PrMergeable.Mergeable &&
    status.isDraft === false &&
    !status.mergeClean &&
    status.mergeBlocked === null &&
    !queued &&
    status.checks === 'passing' &&
    base.state === 'passing';
  if (!confirmed || hidden.length === 0) return [];
  const repository = repositoryOf(status.url);
  const retryable = hidden.every((check) => {
    const { runId, jobId } = jobIdsOfLink(check.link);
    return (
      check.link !== null &&
      runId !== null &&
      jobId !== null &&
      repositoryOf(check.link) === repository &&
      !(base.passed ?? []).some((job) => job.name === check.name && job.runId === runId)
    );
  });
  return retryable ? hidden : [];
}

function statusOf(view: z.output<typeof PrStatusView>): PullRequestStatus {
  return {
    url: view.url,
    state: view.state,
    headSha: view.headRefOid,
    mergeBlocked: MERGE_BLOCKED[view.mergeStateStatus ?? ''] ?? null,
    blockedOnChecks:
      view.mergeStateStatus === 'BLOCKED' && !REVIEW_PENDING.has(view.reviewDecision ?? ''),
    reviewPending:
      view.mergeStateStatus === 'BLOCKED' && REVIEW_PENDING.has(view.reviewDecision ?? ''),
    mergeable: view.mergeable,
    mergeClean: view.mergeStateStatus === 'CLEAN',
    autoMergeOn: view.autoMergeRequest,
    checksFinishedAt: lastCheckFinishedAt(view.statusCheckRollup ?? []),
    isDraft: view.isDraft,
    baseRef: view.baseRefName,
    mergedAt: view.mergedAt,
    mergeSha: view.mergeCommit,
    ...summariseChecks(view.statusCheckRollup ?? []),
    midRun: failuresMidRun(view.statusCheckRollup ?? [], view.url),
  };
}

/**
 * `status` with its report, when an open head has a failed run that a later run passed. `rollup` and
 * `nodes` list the same checks in the same order. A head with an entry 10db can't read gets none.
 */
function withReport(
  status: PullRequestStatus,
  rollup: readonly CheckRollupEntry[],
  nodes: readonly unknown[],
): PullRequestStatus {
  if (status.state !== PrState.Open || rollup.some((item) => item.__typename === 'Unreadable'))
    return status;
  const superseded = supersededFailures(nodes, FAILING_CONCLUSIONS);
  if (superseded.size === 0) return status;
  const { checks, failingChecks } = summariseChecks(rollup.filter((_, at) => !superseded.has(at)));
  return { ...status, report: { checks, failingChecks } };
}

/** The pull request's number when `url` is a pull request of `repo`, else null. */
export function pullNumberIn(repo: string, url: string): number | null {
  if (!prUrlIn(repo).safeParse(url).success) return null;
  const number = /\/pull\/(\d+)$/.exec(new URL(url).pathname)?.[1];
  return number === undefined ? null : Number(number);
}

/** `gh api` asks github.com unless told otherwise. */
function hostArgs(url: string): string[] {
  const { host } = new URL(url);
  return host === 'github.com' ? [] : ['--hostname', host];
}

/**
 * Reads what `gh run view --job <id> --log-failed` printed: the log on exit 0 (empty when no step
 * failed), `not_yet` when gh says the run is still in progress, else a GhError.
 */
function parseJobLog(args: readonly string[], out: GhOutput): JobLog {
  if (out.exitCode === 0) return { kind: 'ready', log: out.stdout };
  if (out.exitCode !== AUTH_REQUIRED_EXIT && RUN_IN_PROGRESS.test(out.stderr.trim()))
    return { kind: 'not_yet' };
  throw failure(args, out);
}

/** An id from a caller goes into gh's arguments: refuse anything that is not an Actions id. */
function actionsId(kind: string, id: string, args: readonly string[]): void {
  if (!ACTIONS_ID.test(id))
    throw new GhError(
      GhFailure.Failed,
      `gh ${args.slice(0, 2).join(' ')} was given ${kind} id ${JSON.stringify(id.slice(0, 40))}, which is not a number`,
    );
}

/** GitHub's no-reply commit address: the account's number and its login. */
const NoreplyEmail = z.string().regex(/^\d+\+[A-Za-z0-9_-]+@users\.noreply\.github\.com$/);

/** A login is one word of letters, digits, hyphens and underscores; gh prints `null` for none. */
const GithubLogin = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,100}$/)
  .refine((login) => login !== 'null');

/** gh's JSON output is a boundary: parse it, and turn a surprise into a GhError. */
function parseOutput<S extends z.ZodType>(
  schema: S,
  args: readonly string[],
  text: string,
): z.output<S> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new GhError(
      GhFailure.Failed,
      `gh ${args.slice(0, 2).join(' ')} printed output that is not JSON`,
    );
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    throw new GhError(
      GhFailure.Failed,
      `gh ${args.slice(0, 2).join(' ')} printed output 10db can't read`,
    );
  return parsed.data;
}

/** `GET /rate_limit`, which costs nothing of the limit it reports; `reset` is in epoch seconds. */
const RateView = z.object({ limit: z.number(), remaining: z.number(), reset: z.number() });
const RateLimitView = z.object({
  resources: z.object({ core: RateView.optional(), graphql: RateView.optional() }),
});

/**
 * A followed pull request read with the calls that ask about one: for a host that refuses the shared
 * query, and a head with more checks than it reads. A failed required-checks or queue read leaves
 * that part unread; gh being down fails the whole read.
 */
async function readAlone(
  gh: Gh,
  input: { readonly repo: string; readonly url: string },
  call: GhCall,
): Promise<WatchedPullRequest> {
  const unread = <T>(read: Promise<T>): Promise<T | null> =>
    read.catch((error: unknown) => {
      if (error instanceof GhError && error.kind === GhFailure.Failed) return null;
      throw error;
    });
  let status: PullRequestStatus | null;
  try {
    status = await gh.prStatus({ repo: input.repo, ref: input.url }, call);
  } catch (error) {
    if (error instanceof GhError && error.kind === GhFailure.Failed) return { error };
    throw error;
  }
  if (status?.state === PrState.Merged)
    return {
      status,
      required: await unread(gh.prRequiredChecks(input, call)),
      queued: null,
      behindBy: null,
    };
  if (status?.state !== PrState.Open)
    return { status, required: null, queued: null, behindBy: null };
  return {
    status,
    required: await unread(gh.prRequiredChecks(input, call)),
    queued: await unread(gh.prInMergeQueue(input, call)),
    behindBy: null,
  };
}

export function createGh(
  run: GhExec,
  /** GitHub refused the shared query, so its pull requests are read one by one, which costs more. */
  onQueryRefused: (message: string) => void = () => undefined,
): Gh {
  // A sign-in seen to work is trusted until a call is refused for it, so nothing asks gh again.
  let signedIn = false;
  const exec: GhExec = async (args, call) => {
    const out = await run(args, call);
    if (out.exitCode === AUTH_REQUIRED_EXIT || (out.exitCode !== 0 && SIGNED_OUT.test(out.stderr)))
      signedIn = false;
    return out;
  };
  async function ok(args: readonly string[], call: GhCall): Promise<string> {
    const out = await exec(args, call);
    if (out.exitCode !== 0) throw failure(args, out);
    return out.stdout;
  }
  const get = createConditionalGet(exec);
  async function unchangedOrNew(path: string, call: GhCall): Promise<string> {
    const out = await get({ path }, call);
    if (out.exitCode !== 0) throw failure(['api', path], out);
    return out.stdout;
  }
  /**
   * Whether the Actions job ended in `conclusion` without ever running (no runner, no step) and its
   * check run carries an annotation matching `note`.
   */
  async function neverRan(
    input: {
      readonly repo: string;
      readonly jobId: string;
      readonly conclusion: string;
      readonly note: RegExp;
    },
    call: GhCall,
  ): Promise<boolean> {
    const { repo, jobId, conclusion, note } = input;
    const jobArgs = ['api', `repos/${repo}/actions/jobs/${jobId}`];
    actionsId('job', jobId, jobArgs);
    const job = parseOutput(ActionsJobView, jobArgs, await ok(jobArgs, call));
    // GitHub reports a job that never got a runner as runner_id 0 and runner_name "" as
    // often as null, so all three read as no runner.
    const hadRunner = (job.runner_id ?? 0) !== 0 || (job.runner_name ?? '') !== '';
    if (job.conclusion !== conclusion || (job.steps ?? []).length > 0 || hadRunner) return false;
    const noteArgs = ['api', `repos/${repo}/check-runs/${jobId}/annotations`];
    const notes = parseOutput(AnnotationsView, noteArgs, await ok(noteArgs, call));
    return notes.some((one) => note.test(one.message ?? ''));
  }
  return {
    async authStatus(call) {
      if (signedIn) return;
      const out = await exec(['auth', 'status', '--active'], call);
      if (out.exitCode !== 0)
        throw new GhError(GhFailure.SignedOut, `gh is not signed in. ${SIGN_IN_IN_SETTINGS}`);
      signedIn = true;
    },
    async authLogin(call) {
      const args = ['api', 'user', '--jq', '.login'];
      const out = await exec(args, call);
      if (
        out.exitCode === AUTH_REQUIRED_EXIT ||
        (out.exitCode !== 0 && SIGNED_OUT.test(out.stderr))
      )
        return null;
      if (out.exitCode !== 0) throw failure(args, out);
      const login = GithubLogin.safeParse(out.stdout.trim());
      if (!login.success)
        throw new GhError(GhFailure.Failed, "gh api user printed a login 10db can't read");
      return login.data;
    },
    async noreplyEmail(call) {
      const args = ['api', 'user', '--jq', '"\\(.id)+\\(.login)@users.noreply.github.com"'];
      const out = await exec(args, call);
      if (out.exitCode !== 0) throw failure(args, out);
      const email = NoreplyEmail.safeParse(out.stdout.trim());
      if (!email.success)
        throw new GhError(GhFailure.Failed, "gh api user printed an account 10db can't read");
      return email.data;
    },
    async prView({ repo, ref }, call) {
      const args = ['pr', 'view', ref, '-R', repo, '--json', 'url,state,isDraft,baseRefName'];
      const out = await exec(args, call);
      if (out.exitCode !== 0 && NO_PR.test(out.stderr)) return null;
      if (out.exitCode !== 0) throw failure(args, out);
      const view = parseOutput(PrView, args, out.stdout);
      return { url: view.url, state: view.state, isDraft: view.isDraft, baseRef: view.baseRefName };
    },
    async mergedPullRequests({ repo, base }, call) {
      const path = `repos/${repo}/pulls?state=closed&base=${encodeURIComponent(base)}&sort=updated&direction=desc&per_page=${String(CLOSED_PULLS_READ)}`;
      const closed = parseOutput(ClosedPulls, ['api', path], await unchangedOrNew(path, call));
      return closed.flatMap((pr) =>
        pr.merged_at === null
          ? []
          : [{ url: pr.html_url, title: pr.title, body: pr.body ?? '', mergedAt: pr.merged_at }],
      );
    },
    async prBody({ repo, ref }, call) {
      const args = ['pr', 'view', ref, '-R', repo, '--json', 'body'];
      const out = await exec(args, call);
      if (out.exitCode !== 0 && (NO_PR.test(out.stderr) || PR_NOT_FOUND.test(out.stderr)))
        return null;
      if (out.exitCode !== 0) throw failure(args, out);
      return parseOutput(z.object({ body: z.string() }), args, out.stdout).body;
    },
    async prBranches({ repo, ref }, call) {
      const args = ['pr', 'view', ref, '-R', repo, '--json', 'headRefName,baseRefName'];
      const out = await exec(args, call);
      if (out.exitCode !== 0 && (NO_PR.test(out.stderr) || PR_NOT_FOUND.test(out.stderr)))
        return null;
      if (out.exitCode !== 0) throw failure(args, out);
      const view = parseOutput(
        z.object({ headRefName: z.string(), baseRefName: z.string() }),
        args,
        out.stdout,
      );
      return { head: view.headRefName, base: view.baseRefName };
    },
    async prStatus({ repo, ref }, call) {
      const args = [
        'pr',
        'view',
        ref,
        '-R',
        repo,
        '--json',
        'url,state,statusCheckRollup,headRefOid,mergeStateStatus,mergeable,reviewDecision,isDraft,baseRefName,autoMergeRequest,mergedAt,mergeCommit',
      ];
      const out = await exec(args, call);
      if (out.exitCode !== 0 && (NO_PR.test(out.stderr) || PR_NOT_FOUND.test(out.stderr)))
        return null;
      if (out.exitCode !== 0) throw failure(args, out);
      return statusOf(parseOutput(PrStatusView, args, out.stdout));
    },
    async watchPullRequests({ repo, urls, compares }, call) {
      const read = new Map<string, WatchedPullRequest>();
      const alone: string[] = [];
      const numbered = urls.flatMap((url) => {
        const number = pullNumberIn(repo, url);
        if (number === null) alone.push(url);
        return number === null ? [] : [{ url, number }];
      });
      const [owner = '', name = ''] = repo.split('/');
      for (let at = 0; at < numbered.length; at += WATCH_PAGE) {
        const page = numbered.slice(at, at + WATCH_PAGE);
        const numbers = page.map((pull) => pull.number);
        const compareOf = new Map(
          page.flatMap(({ url, number }) => {
            const compare = compares?.get(url);
            return compare === undefined ? [] : [[number, compare] as const];
          }),
        );
        const args = [
          'api',
          'graphql',
          ...hostArgs(page[0]?.url ?? ''),
          '-f',
          `query=${watchQuery(numbers, compareOf)}`,
          '-f',
          `owner=${owner}`,
          '-f',
          `name=${name}`,
        ];
        const out = await exec(args, call);
        const answer = watchAnswer(out.stdout, numbers);
        if (answer === null)
          throw out.exitCode === 0
            ? new GhError(GhFailure.Failed, "gh api graphql printed output 10db can't read")
            : failure(args, out);
        if (answer.kind === 'refused') onQueryRefused(answer.message);
        for (const { url, number } of page) {
          const pull = answer.kind === 'answered' ? answer.pulls.get(number) : undefined;
          if (pull === undefined) alone.push(url);
          else if (pull.kind === 'gone')
            read.set(url, { status: null, required: null, queued: null, behindBy: null });
          else if (pull.kind === 'failed')
            read.set(url, { error: new GhError(GhFailure.Failed, `GitHub: ${pull.message}`) });
          else {
            const compare = compareOf.get(number);
            const fields = watchedFields(
              pull.node,
              compare === undefined ? null : { base: compare.base, answer: pull.compare },
            );
            const view = fields === null || fields === 'too_many' ? null : fields.view;
            const parsed = PrStatusView.safeParse(view);
            if (fields === 'too_many') alone.push(url);
            else if (fields === null || !parsed.success)
              read.set(url, {
                error: new GhError(
                  GhFailure.Failed,
                  "gh api graphql printed a pull request 10db can't read",
                ),
              });
            else {
              const status = statusOf(parsed.data);
              const open = status.state === PrState.Open;
              const readsChecks = open || status.state === PrState.Merged;
              const listed =
                readsChecks && fields.required !== null
                  ? requiredChecksOf(args, fields.required)
                  : null;
              const retained =
                listed === null
                  ? []
                  : retainedCancellations(
                      status,
                      fields.inMergeQueue,
                      listed,
                      fields.hiddenCancelled,
                    );
              read.set(url, {
                status: withReport(status, parsed.data.statusCheckRollup ?? [], fields.nodes),
                required:
                  retained.length > 0 && fields.required !== null
                    ? requiredChecksOf(args, [...fields.required, ...retained])
                    : listed,
                queued: open ? fields.inMergeQueue : null,
                behindBy: open ? fields.behindBy : null,
              });
            }
          }
        }
      }
      for (const url of alone) read.set(url, await readAlone(this, { repo, url }, call));
      return read;
    },
    async rateLimits(call) {
      const args = ['api', 'rate_limit'];
      const out = await exec(args, call);
      // A host with rate limiting off answers 404.
      if (out.exitCode !== 0 && out.stderr.includes('HTTP 404')) return [];
      if (out.exitCode !== 0) throw failure(args, out);
      const { resources } = parseOutput(RateLimitView, args, out.stdout);
      return Object.values(RateResource).flatMap((resource) => {
        const reading = resources[resource];
        return reading === undefined
          ? []
          : [
              {
                resource,
                limit: reading.limit,
                remaining: reading.remaining,
                resetAt: reading.reset * 1000,
              },
            ];
      });
    },
    async prRequiredChecks({ repo, url }, call) {
      const args = ['pr', 'checks', url, '-R', repo, '--required', '--json', CHECK_FIELDS];
      return parseRequiredChecks(args, await exec(args, call));
    },
    async prChecks({ repo, url }, call) {
      const args = ['pr', 'checks', url, '-R', repo, '--json', CHECK_FIELDS];
      return parseRequiredChecks(args, await exec(args, call));
    },
    async jobLog({ repo, jobId }, call) {
      const args = ['run', 'view', '--job', jobId, '-R', repo, '--log-failed'];
      actionsId('job', jobId, args);
      return parseJobLog(args, await exec(args, call));
    },
    async runFailedJobs({ repo, runId }, call) {
      const args = ['run', 'view', runId, '-R', repo, '--json', 'jobs'];
      actionsId('run', runId, args);
      const { jobs } = parseOutput(RunJobsView, args, await ok(args, call));
      return jobs
        .filter((job) => FAILED_JOB_CONCLUSIONS.has(job.conclusion ?? ''))
        .map((job) => ({
          name: job.name,
          link: httpsOrNull(job.url),
          jobId: String(job.databaseId),
          runId,
          description: null,
        }));
    },
    async rerunFailed({ repo, runId }, call) {
      const args = ['run', 'rerun', runId, '-R', repo, '--failed'];
      actionsId('run', runId, args);
      await ok(args, call);
    },
    async jobHadNoRunner({ repo, jobId }, call) {
      return neverRan({ repo, jobId, conclusion: 'cancelled', note: NOT_ACQUIRED }, call);
    },
    async jobRefusedForBilling({ repo, jobId }, call) {
      return neverRan({ repo, jobId, conclusion: 'failure', note: REFUSED_FOR_BILLING }, call);
    },
    async baseChecks({ repo, branch }, call) {
      const name = encodeURIComponent(branch);
      const read = async <T>(schema: z.ZodType<T>, path: string): Promise<T> =>
        parseOutput(schema, ['api', path], await unchangedOrNew(path, call));
      const listed = await read(
        BranchCommitsView,
        `repos/${repo}/commits?sha=${name}&per_page=${String(BASE_COMMITS_READ)}`,
      );
      const commits: { sha: string; checks: CommitCheckRun[] }[] = [];
      for (const { sha } of listed) {
        const checks: CommitCheckRun[] = [];
        // A matrix can put a failing run past the first page: read until one comes back short.
        for (let page = 1; ; page += 1) {
          const path = `repos/${repo}/commits/${sha}/check-runs?per_page=100${page === 1 ? '' : `&page=${String(page)}`}`;
          const { check_runs } = await read(CommitCheckRunsView, path);
          checks.push(...check_runs);
          if (check_runs.length < 100) break;
        }
        commits.push({ sha, checks });
      }
      // Read after the check runs, so a run that replaced one of theirs is already listed.
      const { workflow_runs } = await read(
        BranchWorkflowRunsView,
        `repos/${repo}/actions/runs?branch=${name}&per_page=100`,
      );
      const { checks, failedLinks } = judgeBaseChecks(commits, workflow_runs);
      const failedJobs = new Map<string, BaseJob>();
      for (const [check, link] of failedLinks) {
        const { runId, jobId } = jobIdsOfLink(link);
        if (runId !== null && jobId !== null) failedJobs.set(check, { runId, jobId });
      }
      return { checks, failedJobs };
    },
    async baseRequiredContexts({ repo, branch }, call) {
      const name = encodeURIComponent(branch);
      const rulesPath = `repos/${repo}/rules/branches/${name}?per_page=100`;
      const rules = parseOutput(
        BranchRulesView,
        ['api', rulesPath],
        await unchangedOrNew(rulesPath, call),
      );
      const branchPath = `repos/${repo}/branches/${name}`;
      const { protection } = parseOutput(
        BranchProtectionView,
        ['api', branchPath],
        await unchangedOrNew(branchPath, call),
      );
      const classic = protection?.required_status_checks;
      return new Set([
        ...rules.flatMap((rule) =>
          rule.type === 'required_status_checks'
            ? (rule.parameters?.required_status_checks ?? []).map((check) => check.context)
            : [],
        ),
        ...(classic?.contexts ?? []),
        ...(classic?.checks ?? []).map((check) => check.context),
      ]);
    },
    async baseLandingRules({ repo, branch }, call) {
      const name = encodeURIComponent(branch);
      // A read that fails is a read GitHub won't give this account, which is what `unknown` says.
      const read = async (path: string): Promise<string | null> => {
        try {
          return await unchangedOrNew(path, call);
        } catch (error) {
          // No network, signed out or a spent limit says nothing of the base's rules.
          if (
            error instanceof GhError &&
            (error.kind !== GhFailure.Failed || RATE_LIMITED.test(error.message))
          )
            throw error;
          return null;
        }
      };
      const rules = await read(`repos/${repo}/rules/branches/${name}?per_page=100`);
      const branchRead = await read(`repos/${repo}/branches/${name}`);
      const classicChecks = classicChecksNeeded(branchRead)
        ? await read(`repos/${repo}/branches/${name}/protection/required_status_checks`)
        : undefined;
      return landingProtectionOf({ rules, branch: branchRead, classicChecks });
    },
    async prUpdateBranch({ repo, number, expectedHeadSha }, call) {
      const args = [
        'api',
        '-X',
        'PUT',
        `repos/${repo}/pulls/${String(number)}/update-branch`,
        '-f',
        `expected_head_sha=${expectedHeadSha}`,
      ];
      const out = await exec(args, call);
      if (out.exitCode === 0) return { kind: 'accepted' };
      const said = `${out.stdout}\n${out.stderr}`;
      // GitHub's 422 wordings, as recorded; the head one has a typographic apostrophe.
      if (/no new commits on the base branch/i.test(said)) return { kind: 'up_to_date' };
      if (/expected head sha/i.test(said)) return { kind: 'head_moved' };
      if (/merge conflict/i.test(said)) return { kind: 'conflict' };
      const failed = failure(args, out);
      // A refusal GitHub gives its reason for: a 422 worded otherwise, or another client error that
      // retrying won't change (no permission, update branch off for the repository). A limit, a server
      // error or no network is no refusal: it throws, and the request is asked again after the wait.
      if (
        failed.kind === GhFailure.Failed &&
        /HTTP 4\d\d/.test(out.stderr) &&
        !out.stderr.includes('HTTP 429') &&
        !RATE_LIMITED.test(said)
      )
        return { kind: 'refused', reason: failed.message };
      throw failed;
    },
    async prCreate({ repo, base, head, title, bodyFile, draft }, call) {
      const args = [
        'pr',
        'create',
        '-R',
        repo,
        '--base',
        base,
        '--head',
        head,
        '--title',
        title,
        '--body-file',
        bodyFile,
        ...(draft === true ? ['--draft'] : []),
      ];
      // gh prints the new pull request's URL last; parse it, so a notice line is never recorded.
      const prUrl = prUrlIn(repo);
      const lines = (await ok(args, call)).split('\n').map((line) => line.trim());
      for (const line of lines.reverse()) {
        const url = prUrl.safeParse(line);
        if (url.success) return url.data;
      }
      throw new GhError(GhFailure.Failed, `gh pr create printed no pull request URL for ${repo}`);
    },
    async prInMergeQueue({ repo, url }, call) {
      const args = ['api', 'graphql'];
      const [owner, name] = repo.split('/');
      const number = pullNumberIn(repo, url);
      if (owner === undefined || name === undefined || number === null)
        throw new GhError(
          GhFailure.Failed,
          `gh api graphql was given ${JSON.stringify(url.slice(0, 200))}, which is no pull request of ${repo}`,
        );
      args.push(
        '-f',
        `query=${MERGE_QUEUE_QUERY}`,
        '-f',
        `owner=${owner}`,
        '-f',
        `name=${name}`,
        '-F',
        `number=${String(number)}`,
      );
      return parseOutput(MergeQueueView, args, await ok(args, call)).data.repository.pullRequest
        .isInMergeQueue;
    },
    async repoAllowsAutoMerge(repo, call) {
      const args = ['api', `repos/${repo}`];
      return parseOutput(RepoSettings, args, await ok(args, call)).allow_auto_merge;
    },
    async prAutoMerge({ repo, url }, call) {
      await ok(['pr', 'merge', url, '-R', repo, '--auto', '--squash'], call);
    },
    async prDisableAutoMerge({ repo, url }, call) {
      const args = ['pr', 'merge', url, '-R', repo, '--disable-auto'];
      const out = await exec(args, call);
      if (out.exitCode === 0 || AUTO_MERGE_NOT_ENABLED.test(out.stderr)) return;
      throw failure(args, out);
    },
    async prMerge({ repo, url, headSha }, call) {
      await ok(['pr', 'merge', url, '-R', repo, '--squash', '--match-head-commit', headSha], call);
    },
    async prReady({ repo, url }, call) {
      await ok(['pr', 'ready', url, '-R', repo], call);
    },
    async closePullRequest({ repo, url }, call) {
      await ok(['pr', 'close', url, '-R', repo], call);
    },
    async prEditBase({ repo, url, base }, call) {
      await ok(['pr', 'edit', url, '-R', repo, '--base', base], call);
    },
    async prEditBody({ repo, url, bodyFile }, call) {
      await ok(['pr', 'edit', url, '-R', repo, '--body-file', bodyFile], call);
    },
  };
}
