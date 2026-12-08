import { LandingProtection, mintId, type BatchId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import {
  chooseLandingHead,
  IN_FLIGHT_MAX_MS,
  LineWait,
  OUTSTANDING_RETRY_MS,
  type LineCandidate,
  type LineMemory,
} from './landing-line';

const NOW = 10_000_000;
const a = mintId('Batch');
const b = mintId('Batch');
const c = mintId('Batch');

const candidate = (
  batchId: BatchId,
  prNumber: number,
  over: Partial<LineCandidate> = {},
): LineCandidate => ({
  batchId,
  prNumber,
  headSha: `head-${String(prNumber)}`,
  mergeState: 'behind',
  checks: 'passed',
  staleFailure: false,
  inFlightSince: null,
  ...over,
});
const EMPTY: LineMemory = { outstanding: null, skipped: new Map() };
const choose = (
  candidates: readonly LineCandidate[],
  over: Partial<Parameters<typeof chooseLandingHead>[1]> = {},
) =>
  chooseLandingHead(candidates, {
    protection: LandingProtection.UpToDate,
    fullRound: true,
    baseRed: false,
    memory: EMPTY,
    now: NOW,
    ...over,
  });
const update = (batchId: BatchId, n: number) => ({
  kind: 'update',
  batchId,
  expectedHead: `head-${String(n)}`,
});
const none = (why: LineWait) => ({ kind: 'none', why });

describe('chooseLandingHead', () => {
  const inFlightNow = candidate(c, 9, {
    mergeState: 'ready',
    checks: 'pending',
    inFlightSince: NOW - 1000,
  });
  const outstanding = (at: number, tries: number): LineMemory => ({
    outstanding: { batchId: a, fromHead: 'head-3', at, tries },
    skipped: new Map(),
  });
  const table: readonly (readonly [string, ReturnType<typeof choose>, unknown])[] = [
    [
      'a merge queue is left alone',
      choose([candidate(a, 3)], { protection: LandingProtection.MergeQueue }),
      none(LineWait.NotProtected),
    ],
    [
      'no rule is left alone',
      choose([candidate(a, 3)], { protection: LandingProtection.None }),
      none(LineWait.NotProtected),
    ],
    [
      'a partial round does nothing',
      choose([candidate(a, 3)], { fullRound: false }),
      none(LineWait.PartialRound),
    ],
    [
      'a red base does nothing',
      choose([candidate(a, 3)], { baseRed: true }),
      none(LineWait.BaseRed),
    ],
    [
      'the lowest number is updated first',
      choose([candidate(b, 7), candidate(a, 3)]),
      update(a, 3),
    ],
    [
      'a head in flight holds the line',
      choose([candidate(a, 3), inFlightNow]),
      none(LineWait.InFlight),
    ],
    [
      'a head in flight past its bound has left the line',
      choose([candidate(a, 3), { ...inFlightNow, inFlightSince: NOW - IN_FLIGHT_MAX_MS }]),
      update(a, 3),
    ],
    [
      'a stuck pull request holds nothing',
      choose([candidate(b, 2, { mergeState: 'stuck' }), candidate(a, 3)]),
      update(a, 3),
    ],
    [
      "a conflicting one is the catch-up's",
      choose([candidate(b, 2, { mergeState: 'conflicts' })]),
      none(LineWait.Empty),
    ],
    [
      'an unplaced pull request holds the line',
      choose([candidate(b, 2, { mergeState: 'unknown' }), candidate(a, 3)]),
      none(LineWait.Unknown),
    ],
    ['a pending one is updated', choose([candidate(a, 3, { checks: 'pending' })]), update(a, 3)],
    [
      "a failed one is the CI fix's",
      choose([candidate(a, 3, { checks: 'failed' })]),
      none(LineWait.Empty),
    ],
    [
      'a stale failure is updated',
      choose([candidate(a, 3, { checks: 'failed', staleFailure: true })]),
      update(a, 3),
    ],
    [
      'an update waits for the head to move',
      choose([candidate(a, 3), candidate(b, 4)], { memory: outstanding(NOW - 1000, 1) }),
      none(LineWait.Outstanding),
    ],
    [
      'an update that did not take is asked once more',
      choose([candidate(a, 3), candidate(b, 4)], {
        memory: outstanding(NOW - OUTSTANDING_RETRY_MS, 1),
      }),
      update(a, 3),
    ],
    [
      'an update asked twice is skipped, and the line moves on',
      choose([candidate(a, 3), candidate(b, 4)], {
        memory: outstanding(NOW - OUTSTANDING_RETRY_MS, 2),
      }),
      update(b, 4),
    ],
    [
      'an outstanding update whose head moved is over',
      choose([candidate(a, 3, { headSha: 'moved' }), candidate(b, 4)], {
        memory: outstanding(NOW - 1000, 1),
      }),
      { kind: 'update', batchId: a, expectedHead: 'moved' },
    ],
    [
      'a skipped head is passed over until it moves',
      choose([candidate(a, 3), candidate(b, 4)], {
        memory: { outstanding: null, skipped: new Map([[a, { head: 'head-3', why: 'refused' }]]) },
      }),
      update(b, 4),
    ],
  ];
  it.each(table)('%s', (_name, got, expected) => {
    expect(got).toEqual(expected);
  });
});
