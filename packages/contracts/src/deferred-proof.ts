/**
 * Criteria no lane can prove before the merge and the builder cannot usefully try either: they are about what the
 * pull request's checks say, about runs and measurements that only exist after the change has landed, or about
 * flakes, load and many runs, which no single run shows. They are never sent back for proof and never become a
 * card. A closed pattern table, like `hands.ts`: a criterion that matches none is one a session can prove, or one
 * the builder is asked about.
 */
export const DeferredProof = {
  /** Settled by 10db from the pull request's own checks. */
  PullRequestChecks: 'pull_request_checks',
  /** Needs later runs or a later measurement: a dated reminder on the task. */
  Later: 'later',
  /** Flakes, load, many runs: no lane proves it and the builder at a desk could not judge it better. */
  Unprovable: 'unprovable',
} as const;
export type DeferredProof = (typeof DeferredProof)[keyof typeof DeferredProof];

const PULL_REQUEST = String.raw`(?:pull\s+request|pr)`;
const ON_THE_PULL_REQUEST = String.raw`(?:on|in|for)\s+(?:its|the|a|this)\s+${PULL_REQUEST}`;
const GREEN = String.raw`(?:green|passing|pass(?:es)?)`;

/**
 * Anchored to checks: "green" or "passing" on a pull request, or its checks or CI saying so. A bare "pass" is not
 * enough, since "pass" is also an acceptance pass and a verb ("passes the PR number to the API").
 */
const PULL_REQUEST_CHECKS: readonly RegExp[] = [
  new RegExp(String.raw`\b(?:green|passing)\b[^.]{0,40}\b${ON_THE_PULL_REQUEST}\b`, 'i'),
  new RegExp(String.raw`\b${PULL_REQUEST}(?:'s)?\s+(?:checks?|ci)\b[^.]{0,30}\b${GREEN}\b`, 'i'),
  new RegExp(
    String.raw`\b(?:checks?|ci)\b[^.]{0,30}\b${GREEN}\b[^.]{0,30}\b${ON_THE_PULL_REQUEST}\b`,
    'i',
  ),
  new RegExp(
    String.raw`\b${PULL_REQUEST}\s+(?:is\s+|are\s+|goes\s+|turns\s+)?(?:green|passing)\b`,
    'i',
  ),
];

const BEFORE_AFTER = String.raw`before\s*(?:\/|and|vs\.?|versus)\s*after`;
const MEASURED = String.raw`(?:measure\w*|timings?|latency|numbers)`;
const LIVE = String.raw`(?:live|real|production)\s+`;
const TIME_NOUN = String.raw`(?:ci\s+)?(?:runs?|builds?|merges?|releases?|days?|weeks?|months?)`;

/**
 * Tied to runs or time: a count or a period after "next", a delay after the merge, a before/after beside what is
 * measured live. "Iterates over the next page" and "before and after the migration, the table is rebuilt" are not,
 * nor is a plain before/after measurement: a lane takes that itself (`measured-proof.ts`).
 */
const LATER: readonly RegExp[] = [
  new RegExp(String.raw`\bnext\s+(?:~?\d+\+?|few|several|couple\s+of)\s*${TIME_NOUN}\b`, 'i'),
  /\bover\s+the\s+next\s+(?:day|week|month)\b/i,
  /\b\d+\s+(?:days?|weeks?|months?)\s+(?:later|after\s+(?:the\s+)?(?:merge|merging|release|landing|shipping))\b/i,
  new RegExp(String.raw`\b${BEFORE_AFTER}\s+${LIVE}${MEASURED}\b`, 'i'),
  new RegExp(String.raw`\b${LIVE}${MEASURED}\s+(?:(?:taken|made|from)\s+)?${BEFORE_AFTER}\b`, 'i'),
];

const FIRST_RUN = String.raw`\bon\s+its\s+first\s+run\b`;
const NO_RERUN = String.raw`\b(?:no\s+re-?runs?|without\s+(?:a\s+)?(?:re-?runs?|retr(?:y|ies)))\b`;

/**
 * Flakes, load and repetition. "First run" alone is the first-run screen, so it counts only beside "no rerun";
 * "under" alone is a place ("under the loading spinner"), so it counts only before load words.
 */
const UNPROVABLE: readonly RegExp[] = [
  /\b(?:flaky|flakes?|flakiness|intermittent(?:ly)?)\b/i,
  /\bunder\s+load\b/i,
  /\bunder\s+(?:heavy|parallel|concurrent)\b/i,
  new RegExp(String.raw`${FIRST_RUN}[^.]{0,60}${NO_RERUN}`, 'i'),
  new RegExp(String.raw`${NO_RERUN}[^.]{0,60}${FIRST_RUN}`, 'i'),
  /\b\d+\s+(?:consecutive\s+(?:ci\s+)?runs?|(?:ci\s+)?runs?\s+in\s+a\s+row)\b/i,
];

/** How `criterion` is left to the pull request, to later or to no one, or null when it is none of these. */
export function deferredProof(criterion: string): DeferredProof | null {
  // Later first: "green over the next 300 CI runs" needs the runs, not the pull request's checks.
  if (LATER.some((p) => p.test(criterion))) return DeferredProof.Later;
  // Before the pull request: "no longer flaky on its pull request" is not settled by one green run.
  if (UNPROVABLE.some((p) => p.test(criterion))) return DeferredProof.Unprovable;
  if (PULL_REQUEST_CHECKS.some((p) => p.test(criterion))) return DeferredProof.PullRequestChecks;
  return null;
}

const UNIT = String.raw`(?:ms|milliseconds?|s|secs?|seconds?)`;

const TIMING: readonly RegExp[] = [
  /\b(?:timings?|timed|latency|how\s+long)\b/i,
  new RegExp(
    String.raw`\b(?:finish(?:es)?|complet(?:es?)|takes?|took|responds?)\b[^.]{0,20}?\s~?\d+(?:\.\d+)?\s*${UNIT}\b`,
    'i',
  ),
  new RegExp(String.raw`\b(?:under|less\s+than|faster\s+than)\s+~?\d+(?:\.\d+)?\s*${UNIT}\b`, 'i'),
];

/**
 * A criterion about how long a run takes: a lane can run it and read the clock. A time the builder is to see on
 * screen ("the toast stays for 2 seconds") is not one.
 */
export function isTiming(criterion: string): boolean {
  return TIMING.some((p) => p.test(criterion));
}
