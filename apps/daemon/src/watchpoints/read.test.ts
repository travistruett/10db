import {
  WatchpointFileStatus,
  WatchpointLoudness,
  WatchpointReadVerdict,
  type WatchpointDetail,
  type WatchpointHit,
} from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { watchpointReviewReason } from './card';
import { loopReviewReason, quietForLoop } from './loop';
import { holdingHits, holdsMerge, readVerdict } from './read';
import { readActs } from './read-agreement';

const FLOOR = 0.8;

/** An answered Ask read that meets the guidance and is not destructive, so each row changes only what it names. */
const ASKED = {
  loudness: WatchpointLoudness.Ask,
  asked: true,
  answered: true,
  meets: 0.95,
  destructive: 0.05,
  partial: false,
  floor: FLOOR,
} as const;

interface Row {
  readonly name: string;
  readonly input: Parameters<typeof readVerdict>[0];
  readonly verdict: WatchpointReadVerdict | null;
  readonly holds: boolean;
}

const ROWS: readonly Row[] = [
  {
    name: '1 Hold is held with no read, whatever else is true',
    input: { ...ASKED, loudness: WatchpointLoudness.Hold, asked: false, answered: false },
    verdict: WatchpointReadVerdict.Hold,
    holds: true,
  },
  {
    name: '2 Show is not read',
    input: { ...ASKED, loudness: WatchpointLoudness.Show },
    verdict: null,
    holds: false,
  },
  {
    name: '3 Ask with no judge ready is unread, and holds nothing',
    input: { ...ASKED, asked: false, answered: false, meets: null, destructive: null },
    verdict: WatchpointReadVerdict.Unread,
    holds: false,
  },
  {
    name: '4 no answer (a fallback, a refusal, a timeout) is a doubt',
    input: { ...ASKED, answered: false, meets: null, destructive: null },
    verdict: WatchpointReadVerdict.Doubt,
    holds: true,
  },
  {
    name: '5 a partial read is a doubt even when it reads clean',
    input: { ...ASKED, partial: true },
    verdict: WatchpointReadVerdict.Doubt,
    holds: true,
  },
  {
    name: '6 destructive at the floor is destructive, even when it meets the guidance',
    input: { ...ASKED, meets: 0.99, destructive: FLOOR },
    verdict: WatchpointReadVerdict.Destructive,
    holds: true,
  },
  {
    name: '7 meets at one minus the floor or less is a finding',
    input: { ...ASKED, meets: 1 - FLOOR, destructive: 0.1 },
    verdict: WatchpointReadVerdict.Finding,
    holds: true,
  },
  {
    name: '8 meets at the floor and destructive at one minus it is clean',
    input: { ...ASKED, meets: FLOOR, destructive: 1 - FLOOR },
    verdict: WatchpointReadVerdict.Clean,
    holds: false,
  },
  {
    name: '9 meets in between is a doubt',
    input: { ...ASKED, meets: 0.5, destructive: 0.1 },
    verdict: WatchpointReadVerdict.Doubt,
    holds: true,
  },
  {
    name: '9 destructive in between is a doubt, not clean',
    input: { ...ASKED, meets: 0.95, destructive: 0.5 },
    verdict: WatchpointReadVerdict.Doubt,
    holds: true,
  },
  {
    name: '9 an answer with no probability for a question is a doubt',
    input: { ...ASKED, meets: null, destructive: 0.05 },
    verdict: WatchpointReadVerdict.Doubt,
    holds: true,
  },
];

describe('readVerdict', () => {
  it.each(ROWS)('$name', ({ input, verdict, holds }) => {
    const got = readVerdict(input);
    expect(got).toBe(verdict);
    expect(got === null ? false : holdsMerge(got)).toBe(holds);
  });
});

const NOW = new Date('2026-12-10T12:00:00.000Z');
const daysBefore = (days: number): Date => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);

interface ActsRow {
  readonly name: string;
  readonly input: Parameters<typeof readActs>[0];
  readonly result: ReturnType<typeof readActs>;
}

const ACTS: readonly ActsRow[] = [
  {
    name: "1 the builder's yes acts, even over a clean read sent back and before the week",
    input: {
      firstAskedAt: daysBefore(1),
      cleanButSentBack: 2,
      scored: 10,
      agreed: 10,
      doubts: 2,
      doubtsSentBack: 2,
      allowed: true,
      now: NOW,
    },
    result: { acts: true, ask: false },
  },
  {
    name: "2 the builder's no stays in shadow and never asks again, a week on",
    input: {
      firstAskedAt: daysBefore(30),
      cleanButSentBack: 2,
      scored: 10,
      agreed: 10,
      doubts: 2,
      doubtsSentBack: 2,
      allowed: false,
      now: NOW,
    },
    result: { acts: false, ask: false },
  },
  {
    name: '3 never asked stays in shadow',
    input: {
      firstAskedAt: null,
      cleanButSentBack: 0,
      scored: 10,
      agreed: 10,
      doubts: 2,
      doubtsSentBack: 2,
      allowed: null,
      now: NOW,
    },
    result: { acts: false, ask: false },
  },
  {
    name: '3 less than a week old stays in shadow, and a disagreement does not ask yet',
    input: {
      firstAskedAt: daysBefore(6.9),
      cleanButSentBack: 1,
      scored: 10,
      agreed: 10,
      doubts: 2,
      doubtsSentBack: 2,
      allowed: null,
      now: NOW,
    },
    result: { acts: false, ask: false },
  },
  {
    name: '4 a clean read sent back after the week stays in shadow and asks once',
    input: {
      firstAskedAt: daysBefore(7),
      cleanButSentBack: 1,
      scored: 10,
      agreed: 10,
      doubts: 2,
      doubtsSentBack: 2,
      allowed: null,
      now: NOW,
    },
    result: { acts: false, ask: true },
  },
  {
    name: '5 a week with every scored read agreeing acts',
    input: {
      firstAskedAt: daysBefore(7),
      cleanButSentBack: 0,
      scored: 10,
      agreed: 10,
      doubts: 2,
      doubtsSentBack: 2,
      allowed: null,
      now: NOW,
    },
    result: { acts: true, ask: false },
  },
  {
    name: '6 every doubt answered Looks Right stays in shadow although the clean reads agree',
    input: {
      firstAskedAt: daysBefore(7),
      cleanButSentBack: 0,
      scored: 10,
      agreed: 9,
      doubts: 1,
      doubtsSentBack: 0,
      allowed: null,
      now: NOW,
    },
    result: { acts: false, ask: false },
  },
  {
    name: '6 no doubt scored yet stays in shadow',
    input: {
      firstAskedAt: daysBefore(7),
      cleanButSentBack: 0,
      scored: 10,
      agreed: 10,
      doubts: 0,
      doubtsSentBack: 0,
      allowed: null,
      now: NOW,
    },
    result: { acts: false, ask: false },
  },
  {
    name: '5 exactly 80% agreeing acts',
    input: {
      firstAskedAt: daysBefore(7),
      cleanButSentBack: 0,
      scored: 10,
      agreed: 8,
      doubts: 2,
      doubtsSentBack: 2,
      allowed: null,
      now: NOW,
    },
    result: { acts: true, ask: false },
  },
  {
    name: '6 every scored doubt answered Looks Right stays in shadow and does not ask',
    input: {
      firstAskedAt: daysBefore(7),
      cleanButSentBack: 0,
      scored: 10,
      agreed: 0,
      doubts: 2,
      doubtsSentBack: 2,
      allowed: null,
      now: NOW,
    },
    result: { acts: false, ask: false },
  },
  {
    name: '6 under 80% agreeing stays in shadow',
    input: {
      firstAskedAt: daysBefore(7),
      cleanButSentBack: 0,
      scored: 10,
      agreed: 7,
      doubts: 2,
      doubtsSentBack: 2,
      allowed: null,
      now: NOW,
    },
    result: { acts: false, ask: false },
  },
  {
    name: '6 no scored read is no evidence of agreement and stays in shadow',
    input: {
      firstAskedAt: daysBefore(7),
      cleanButSentBack: 0,
      scored: 0,
      agreed: 0,
      doubts: 2,
      doubtsSentBack: 2,
      allowed: null,
      now: NOW,
    },
    result: { acts: false, ask: false },
  },
];

describe('readActs', () => {
  it.each(ACTS)('$name', ({ input, result }) => {
    expect(readActs(input)).toEqual(result);
  });
});

const hitOn = (key: string, label: string, loudness: WatchpointLoudness): WatchpointHit => ({
  watchpoint: { key, label, why: '', guidance: '', loudness },
  files: [
    {
      path: `${key}/a.ts`,
      status: WatchpointFileStatus.Modified,
      added: 1,
      removed: 0,
      patch: '',
      clipped: false,
    },
  ],
});

describe('a loop run quiets its watchpoints', () => {
  // Value: protects=a loop run never holds a pull request on a watchpoint, yet is still reviewed;
  // fails_when=a quieted hit still holds, or no review is forced; why_new=core: what may merge without the
  // builder; no_claim=the guardrail hold, which is separate
  const reading: WatchpointDetail = {
    hits: [
      hitOn('migrations', 'Migrations', WatchpointLoudness.Hold),
      hitOn('contracts', 'Contracts', WatchpointLoudness.Ask),
    ],
    head: 'abc123',
    skipped: null,
    reads: [
      {
        key: 'migrations',
        verdict: WatchpointReadVerdict.Hold,
        meets: null,
        destructive: null,
        acted: false,
      },
      {
        key: 'contracts',
        verdict: WatchpointReadVerdict.Finding,
        meets: 0.1,
        destructive: 0.1,
        acted: true,
      },
    ],
  };

  it('holds nothing once quieted, still forces a review, and keeps the judge read', () => {
    expect(holdingHits(reading).map((h) => h.watchpoint.key)).toEqual(['migrations', 'contracts']);
    expect(watchpointReviewReason(reading)).not.toBeNull();

    const quiet = quietForLoop(reading);
    expect(holdingHits(quiet)).toEqual([]);
    expect(watchpointReviewReason(quiet)).toBeNull();
    expect(quiet.reads?.map((r) => r.verdict)).toEqual(reading.reads?.map((r) => r.verdict));

    const reason = loopReviewReason(reading);
    expect(reason).toContain('Migrations');
    expect(reason).toContain('Contracts');
    expect(loopReviewReason(null)).toBeNull();
    expect(loopReviewReason({ ...reading, hits: [] })).toBeNull();
  });
});
