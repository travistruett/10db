import { LandingProtection, type BatchId } from '@10db/contracts';

// The landing line: where a base requires pull requests to be up to date, one of 10db's own is moved
// onto the latest base at a time, so the checks that pass are the checks of what lands. This file only
// chooses; the watch reads the pull requests, remembers the line and makes the request.

/** One 10db pull request on a base, as the watch read it. */
export interface LineCandidate {
  readonly batchId: BatchId;
  readonly prNumber: number;
  readonly headSha: string;
  readonly mergeState: 'behind' | 'conflicts' | 'ready' | 'unknown' | 'stuck';
  readonly checks: 'passed' | 'pending' | 'failed';
  /** Failing only on checks the base has since passed (it waited on a red base that recovered). */
  readonly staleFailure: boolean;
  /** When this head entered the line's "in flight" state; null when it isn't in flight. */
  readonly inFlightSince: number | null;
}

/** What the line remembers of one base between rounds. */
export interface LineMemory {
  readonly outstanding: {
    readonly batchId: BatchId;
    readonly fromHead: string;
    readonly at: number;
    readonly tries: number;
  } | null;
  /** Skipped at a head, with why; cleared when that batch's head moves. */
  readonly skipped: ReadonlyMap<BatchId, { readonly head: string; readonly why: string }>;
}

export const LineWait = {
  NotProtected: 'not_protected',
  PartialRound: 'partial_round',
  BaseRed: 'base_red',
  InFlight: 'in_flight',
  Outstanding: 'outstanding',
  Unknown: 'unknown',
  Empty: 'empty',
} as const;
export type LineWait = (typeof LineWait)[keyof typeof LineWait];

export type LineChoice =
  | { readonly kind: 'none'; readonly why: LineWait }
  | { readonly kind: 'update'; readonly batchId: BatchId; readonly expectedHead: string };

/** How long a head may be in flight before it leaves the line. */
/** What the local checkout says of a pull request's branch before the line asks GitHub to update it. */
export type LineBranchCheck =
  | { readonly kind: 'free' }
  /** A catch-up, retry, CI fix or unpushed merge works on it; that ends by itself. */
  | { readonly kind: 'busy'; readonly why: string }
  /** The local branch holds commits GitHub's head lacks; only the builder ends that. */
  | { readonly kind: 'not_free'; readonly why: string }
  /** The check itself failed (git or the network): it says nothing of the branch. */
  | { readonly kind: 'unchecked'; readonly why: string };

/** The skip of a head whose local branch is not free; it is checked again every round. */
export const SKIP_BRANCH_NOT_FREE = 'the local branch is not free';

export const IN_FLIGHT_MAX_MS = 60 * 60_000;
/** How long an accepted update may leave the head unchanged before it is asked again. */
export const OUTSTANDING_RETRY_MS = 15 * 60_000;
/** How many rounds a pull request GitHub can't yet place holds the line before it counts as stuck. */
export const UNKNOWN_MAX_ROUNDS = 3;

const inFlight = (candidate: LineCandidate, now: number): boolean =>
  candidate.mergeState === 'ready' &&
  candidate.checks !== 'failed' &&
  candidate.inFlightSince !== null &&
  now - candidate.inFlightSince < IN_FLIGHT_MAX_MS;

/**
 * Whether the line would move this pull request when its turn came: it is behind its base, its
 * checks passed, are pending or failed only on what the base has since fixed, and it was not skipped
 * at this head.
 */
export function waitsForTurn(candidate: LineCandidate, memory: LineMemory): boolean {
  if (candidate.mergeState !== 'behind') return false;
  if (candidate.checks === 'failed' && !candidate.staleFailure) return false;
  if (memory.skipped.get(candidate.batchId)?.head === candidate.headSha) return false;
  // A pull request whose update did not take twice is skipped at that head.
  const { outstanding } = memory;
  return !(
    outstanding?.batchId === candidate.batchId &&
    outstanding.fromHead === candidate.headSha &&
    outstanding.tries >= 2
  );
}

/**
 * Which pull request, if any, to move onto its base now. One at a time: nothing is chosen while a
 * head is in flight, an update is outstanding, or GitHub can't yet say where a pull request stands. A
 * head in flight past `IN_FLIGHT_MAX_MS` has left the line: it blocks nothing, and is moved again
 * only when it next reads behind.
 */
export function chooseLandingHead(
  candidates: readonly LineCandidate[],
  ctx: {
    readonly protection: LandingProtection;
    readonly fullRound: boolean;
    readonly baseRed: boolean;
    readonly memory: LineMemory;
    readonly now: number;
  },
): LineChoice {
  const none = (why: LineWait): LineChoice => ({ kind: 'none', why });
  if (ctx.protection !== LandingProtection.UpToDate) return none(LineWait.NotProtected);
  if (!ctx.fullRound) return none(LineWait.PartialRound);
  if (ctx.baseRed) return none(LineWait.BaseRed);
  if (candidates.some((candidate) => inFlight(candidate, ctx.now))) return none(LineWait.InFlight);

  const { outstanding } = ctx.memory;
  const waitingOn =
    outstanding === null
      ? undefined
      : candidates.find(
          (candidate) =>
            candidate.batchId === outstanding.batchId && candidate.headSha === outstanding.fromHead,
        );
  if (outstanding !== null && waitingOn !== undefined) {
    if (ctx.now - outstanding.at < OUTSTANDING_RETRY_MS) return none(LineWait.Outstanding);
    // The update did not move the head once: ask the same pull request again. After that it is skipped.
    if (outstanding.tries < 2 && waitingOn.mergeState === 'behind')
      return { kind: 'update', batchId: waitingOn.batchId, expectedHead: waitingOn.headSha };
  }
  if (candidates.some((candidate) => candidate.mergeState === 'unknown'))
    return none(LineWait.Unknown);

  const eligible = candidates
    .filter((candidate) => waitsForTurn(candidate, ctx.memory))
    .toSorted((a, b) => a.prNumber - b.prNumber);
  const next = eligible[0];
  return next === undefined
    ? none(LineWait.Empty)
    : { kind: 'update', batchId: next.batchId, expectedHead: next.headSha };
}
