import {
  BatchState,
  PullRequestChecks,
  PullRequestMergeBlocked,
  PullRequestState,
  RequiredChecksState,
  type BatchDto,
  type BatchId,
  CiStopped,
  type RequiredCheckJobDto,
  type WorkstreamSummaryDto,
} from '@10db/contracts';
import type { MantineColor } from '@mantine/core';

/** Where a CI line sends the builder: a job's page, else the pull request's checks. */
export interface CiLink {
  readonly url: string;
  readonly label: string;
}

/** The pull request line of a pull request that has required checks (CI-decides spec §5). */
export interface CiLine {
  readonly line: string;
  readonly color: MantineColor;
  /** Null when the pull request is not an https github.com address, which the app never links. */
  readonly link: CiLink | null;
}

/** An https github.com address, the only kind the app opens; null for anything else. */
function githubUrl(url: string | null): string | null {
  if (url === null) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === 'github.com' ? url : null;
  } catch {
    return null;
  }
}

/** The batch states in which a CI fix is still being made. */
const FIX_RUNNING: ReadonlySet<BatchState> = new Set([
  BatchState.Cutting,
  BatchState.Open,
  BatchState.Shipping,
]);

/**
 * The batches with each CI fix batch titled by its fix task, as the line names it (CI-decides spec
 * §5). A fix batch starts with its task's title, but the task can be renamed; the workstream's
 * `taskTitle` is the task's current one. A person can add a task to a fix batch that failed to ship,
 * so the batch can have several workstreams; the CI fix task is the one the watch made, which is the
 * batch's oldest workstream (the first listed when two share a `createdAt`). A fix batch with no
 * workstream keeps its own title. Give `ciLine` the result, so its "fixing in" names the task.
 */
export function withFixTaskTitles(
  batches: readonly BatchDto[],
  workstreams: readonly WorkstreamSummaryDto[],
): BatchDto[] {
  const oldest = new Map<BatchId, WorkstreamSummaryDto>();
  for (const ws of workstreams) {
    if (ws.batchId === null) continue;
    const seen = oldest.get(ws.batchId);
    if (seen === undefined || ws.createdAt < seen.createdAt) oldest.set(ws.batchId, ws);
  }
  return batches.map((b) => {
    const title = b.ciFixOf === null ? undefined : oldest.get(b.id)?.taskTitle;
    return title === undefined ? b : { ...b, title };
  });
}

/** The pull request's checks page, or null unless the pull request is an https github.com address. */
function checksLink(prUrl: string): CiLink | null {
  const url = githubUrl(prUrl);
  return url === null ? null : { url: `${url}/checks`, label: 'CI Checks' };
}

function jobLink(jobs: readonly RequiredCheckJobDto[], prUrl: string): CiLink | null {
  const url = jobs.map((j) => githubUrl(j.link)).find((u) => u !== null);
  return url ? { url, label: 'CI Job' } : checksLink(prUrl);
}

/** The root only supplies CI facts to a repair of the same project and actual pull request. */
function ciRoot(batch: BatchDto, batches: readonly BatchDto[]): BatchDto {
  if (batch.ciFixOf === null) return batch;
  return (
    batches.find(
      (candidate) =>
        candidate.id === batch.ciFixOf &&
        candidate.projectId === batch.projectId &&
        candidate.prUrl !== null &&
        candidate.prUrl === batch.prUrl,
    ) ?? batch
  );
}

/** Why CI stopped for this batch's pull request, including a shipped repair's root-owned stop. */
export function ciStoppedFor(
  batch: BatchDto | undefined,
  batches: readonly BatchDto[],
): CiStopped | null {
  if (batch === undefined || batch.state !== BatchState.Shipped) return null;
  return ciRoot(batch, batches).ciStopped;
}

const STOP_REASON: Record<CiStopped, string> = {
  [CiStopped.Limit]: 'fix limit reached',
  [CiStopped.NoChange]: 'last fix made no change',
  [CiStopped.NoLog]: 'no failure log available',
  [CiStopped.NoCut]: 'could not start a fix',
};

/** A short GitHub pull request number, else the ordinary label. */
function pullRequestIdentity(url: string): string {
  const parsed = githubUrl(url);
  if (parsed === null) return 'Pull request';
  const match = /^\/[^/]+\/[^/]+\/pull\/(\d+)(?:\/|$)/.exec(new URL(parsed).pathname);
  return match?.[1] ? `PR #${match[1]}` : 'Pull request';
}

/** The states of a pass's batch whose pull request can be open before it ships. */
const PASS_UNSHIPPED: ReadonlySet<BatchState> = new Set([
  BatchState.Open,
  BatchState.Shipping,
  BatchState.Failed,
]);

/**
 * Whether this is a Workbench pass's batch that may have a pull request before it ships. What the
 * pull request says then shows beside its pages' own states.
 */
export function passUnshipped(batch: BatchDto): boolean {
  return batch.passId != null && PASS_UNSHIPPED.has(batch.state);
}

/**
 * What the pull request's required checks say of a batch's tasks, or null when today's line stands:
 * no required checks, a pull request that is closed or unreadable, or a batch that has not shipped
 * (`passUnshipped` aside).
 * A CI fix batch shares its root's pull request, and the required checks are stored on the root
 * only, so `batches` is searched for the root and for the fixes made for it. "Fixing in" names the
 * fix batch's title, which is the fix task's when `batches` went through `withFixTaskTitles`.
 */
export function ciLine(batch: BatchDto | undefined, batches: readonly BatchDto[]): CiLine | null {
  if (!batch?.prUrl || (batch.state !== BatchState.Shipped && !passUnshipped(batch))) return null;
  const root = ciRoot(batch, batches);
  const required = root.prRequired;
  const checks = checksLink(batch.prUrl);
  // In the merge queue the pull request waits its turn, whatever its checks say: the queue's own
  // group run is what is left, and 10db pushes nothing meanwhile. Open only: a merged pull request
  // has left the queue, and the watch clears the mark on the next read.
  if (
    batch.pr?.state === PullRequestState.Open &&
    root.prMergeBlocked === PullRequestMergeBlocked.Queued
  )
    return {
      line: 'Pull request open · queued to merge',
      color: 'blue',
      link: githubUrl(batch.prUrl) ? { url: batch.prUrl, label: 'Pull Request' } : null,
    };
  if (required === null || required.state === RequiredChecksState.None) return null;
  if (batch.pr?.state === PullRequestState.Merged)
    return { line: 'Merged · CI passed', color: 'green', link: checks };
  if (batch.pr?.state !== PullRequestState.Open) return null;
  const base = batch.baseBranch;
  // Where the base requires up-to-date branches 10db moves its own pull requests onto it one at a
  // time, so a behind one waits its turn: it is no fault.
  if (root.landingInLine)
    return {
      line: `Pull request open · waiting its turn to land on ${base}`,
      color: 'gray',
      link: githubUrl(batch.prUrl) ? { url: batch.prUrl, label: 'Pull Request' } : null,
    };
  if (root.prMergeBlocked !== null) {
    const how =
      root.prMergeBlocked === PullRequestMergeBlocked.Conflicts ? 'conflicts with' : 'behind';
    // `queued` returned above, so what is left here is a conflict or a base that moved on.
    return {
      line: `Pull request open · ${how} ${base}`,
      color: 'red',
      link: githubUrl(batch.prUrl) ? { url: batch.prUrl, label: 'Pull Request' } : null,
    };
  }
  switch (required.state) {
    case RequiredChecksState.Pending:
      return {
        line: 'Pull request open · CI running',
        color: 'blue',
        link: jobLink(required.pending, batch.prUrl),
      };
    case RequiredChecksState.Cancelled: {
      const named = required.cancelled[0] ? `: ${required.cancelled[0].name}` : '';
      return {
        line: `Pull request open · CI cancelled${named}`,
        color: 'orange',
        link: jobLink(required.cancelled, batch.prUrl),
      };
    }
    case RequiredChecksState.Passing:
      // GitHub can report only the fast required jobs before a final dependent job exists.
      if (root.pr?.state !== PullRequestState.Open) return null;
      if (root.pr.checks === PullRequestChecks.Pending)
        return { line: 'Pull request open · CI running', color: 'blue', link: checks };
      if (root.pr.checks !== PullRequestChecks.Passing) return null;
      return { line: 'Pull request open · CI passed', color: 'green', link: checks };
    case RequiredChecksState.Failing: {
      const names = [...new Set(required.failing.map((failed) => failed.name))];
      const named = names.length > 0 ? `: ${names.join(', ')}` : '';
      const jobs = [
        ...new Set(
          (root.pr?.failingChecks ?? [])
            .map((failed) => failed.name)
            .filter((name) => !names.includes(name)),
        ),
      ];
      const jobNames = jobs.length > 0 ? ` · ${jobs.join(', ')} failed` : '';
      const fixes = batches.filter(
        (candidate) =>
          candidate.ciFixOf === root.id &&
          candidate.projectId === root.projectId &&
          // The repair gets the root's URL only when it ships.
          (candidate.prUrl === root.prUrl ||
            (candidate.prUrl === null && FIX_RUNNING.has(candidate.state))),
      );
      const running = fixes.find((b) => FIX_RUNNING.has(b.state));
      const submitted = fixes.filter((b) => b.state === BatchState.Shipped);
      let tail = '';
      if (running) tail = ` · fixing in "${running.title}"`;
      else if (root.ciStopped !== null) {
        const count = submitted.length;
        const after = count ? ` after ${String(count)} ${count === 1 ? 'fix' : 'fixes'}` : '';
        tail = ` · ${STOP_REASON[root.ciStopped]}${after}`;
      } else if (submitted.length > 0) {
        tail = ` · ${String(submitted.length)} ${submitted.length === 1 ? 'fix' : 'fixes'} submitted · waiting for CI to update`;
      }
      const identity =
        fixes.length > 0 || root.ciStopped !== null
          ? pullRequestIdentity(batch.prUrl)
          : 'Pull request open';
      const failure =
        jobs.length > 0 ? `${jobNames} (${names.join(', ') || 'CI'})` : ` · CI failed${named}`;
      return {
        line: `${identity}${failure}${tail}`,
        color: 'red',
        link:
          fixes.length > 0 && githubUrl(batch.prUrl)
            ? { url: batch.prUrl, label: pullRequestIdentity(batch.prUrl) }
            : jobLink(required.failing, batch.prUrl),
      };
    }
  }
}

export interface CiWords {
  readonly text: string;
  readonly color: MantineColor;
  /** 10db is putting the failure right: a fix is being made, or pushed and waiting for the checks it started. */
  readonly fixing?: true;
}

/**
 * The same facts as `ciLine` in the few words a card has room for: "2 checks failed". Null exactly when
 * `ciLine` is, and once the pull request merged, when the card's column says it.
 */
export function ciWords(batch: BatchDto | undefined, batches: readonly BatchDto[]): CiWords | null {
  const line = ciLine(batch, batches);
  if (line === null || batch === undefined || batch.pr?.state === PullRequestState.Merged)
    return null;
  const root = ciRoot(batch, batches);
  if (root.prMergeBlocked === PullRequestMergeBlocked.Queued)
    return { text: 'Queued to merge', color: 'gray' };
  if (root.landingInLine) return { text: 'Waiting its turn to land', color: 'gray' };
  if (root.prMergeBlocked !== null)
    return {
      text:
        root.prMergeBlocked === PullRequestMergeBlocked.Conflicts
          ? `Conflicts with ${batch.baseBranch}`
          : `Behind ${batch.baseBranch}`,
      color: 'red',
    };
  if (line.color === 'green') return { text: 'Checks passed', color: 'green' };
  if (line.color === 'orange') return { text: 'Checks were cancelled', color: 'orange' };
  if (line.color !== 'red') return { text: 'Checks running', color: 'gray' };
  const fixes = batches.filter((b) => b.ciFixOf === root.id && b.projectId === root.projectId);
  if (fixes.some((b) => FIX_RUNNING.has(b.state)))
    return { text: 'Fixing failed checks', color: 'blue', fixing: true };
  // A pushed fix is judged by the checks it started: until they report, there is nothing to act on.
  const pushed = fixes.some((b) => b.state === BatchState.Shipped && b.prUrl === root.prUrl);
  if (pushed && root.ciStopped === null)
    return { text: 'Fix pushed, checks running', color: 'gray', fixing: true };
  const failed = new Set(root.prRequired?.failing.map((check) => check.name)).size;
  // GitHub can say the checks failed before it names one.
  if (failed === 0) return { text: 'Checks failed', color: 'red' };
  return { text: failed > 1 ? `${String(failed)} checks failed` : '1 check failed', color: 'red' };
}

/** What stops the pull request of a Workbench pass that is still open; null when nothing does. */
export function passFailure(
  batch: BatchDto | undefined,
  batches: readonly BatchDto[],
): CiWords | null {
  const words = batch !== undefined && passUnshipped(batch) ? ciWords(batch, batches) : null;
  return words?.color === 'red' ? words : null;
}
