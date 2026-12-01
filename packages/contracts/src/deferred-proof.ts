/**
 * Criteria no lane can prove before the merge and the builder cannot usefully try either: they are about what the
 * pull request's checks say, or about runs and measurements that only exist after the change has landed. They are
 * never sent back for proof and never become a card. A closed pattern table, like `hands.ts`: a criterion that
 * matches none is one a session can prove, or one the builder is asked about.
 */
export const DeferredProof = {
  /** Settled by 10db from the pull request's own checks. */
  PullRequestChecks: 'pull_request_checks',
  /** Needs later runs or a later measurement: a dated reminder on the task. */
  Later: 'later',
} as const;
export type DeferredProof = (typeof DeferredProof)[keyof typeof DeferredProof];

const PULL_REQUEST = String.raw`(?:pull\s+request|pr)`;
const GREEN = String.raw`(?:green|passing|passes|passed|pass)`;

const PULL_REQUEST_CHECKS: readonly RegExp[] = [
  new RegExp(String.raw`\b${GREEN}\b[^.]{0,40}\b${PULL_REQUEST}\b`, 'i'),
  new RegExp(String.raw`\b${PULL_REQUEST}\b[^.]{0,40}\b${GREEN}\b`, 'i'),
];

const BEFORE_AFTER = String.raw`before\s*(?:\/|and|vs\.?|versus)\s*after`;
const MEASURED = String.raw`(?:measure\w*|timings?|latency|numbers)`;

const LATER: readonly RegExp[] = [
  /\bover\s+the\s+next\b/i,
  /\bnext\s+~?\d+\+?\s*(?:ci\s+)?(?:runs?|builds?|merges?|days?|weeks?|months?)\b/i,
  /\b\d+\s+(?:days?|weeks?|months?)\s+(?:after|later)\b/i,
  new RegExp(String.raw`\b${BEFORE_AFTER}\b[^.]{0,60}\b${MEASURED}\b`, 'i'),
  new RegExp(String.raw`\b${MEASURED}\b[^.]{0,60}\b${BEFORE_AFTER}\b`, 'i'),
];

/** How `criterion` is left to the pull request or to later, or null when it is neither. */
export function deferredProof(criterion: string): DeferredProof | null {
  // Later first: "green over the next 300 CI runs" needs the runs, not the pull request's checks.
  if (LATER.some((p) => p.test(criterion))) return DeferredProof.Later;
  if (PULL_REQUEST_CHECKS.some((p) => p.test(criterion))) return DeferredProof.PullRequestChecks;
  return null;
}

/** A criterion about how long something takes: a lane can run it and read the clock. */
export function isTiming(criterion: string): boolean {
  return /\b(?:timing|timings|timed|latency|how\s+long|duration|\d+(?:\.\d+)?\s*(?:ms|milliseconds?|seconds?|secs?))\b/i.test(
    criterion,
  );
}
