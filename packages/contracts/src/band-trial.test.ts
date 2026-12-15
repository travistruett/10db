import { describe, expect, it } from 'vitest';
import {
  advanceBandTrial,
  drawArm,
  EQUAL_BAND_WEIGHTS,
  INITIAL_BAND_TRIAL,
  type ArmEvidence,
  type BandTrialState,
  type TrialEvidence,
} from './band-trial';

/** A seeded generator, so the bootstrap gives the same answer every run. */
function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `n` finished tasks that crossed, each costing about `cost`, with `passRate` of them passing first review. */
function arm(n: number, cost: number, passRate: number): ArmEvidence {
  const passed = Math.round(n * passRate);
  return {
    crossed: n,
    costs: Array.from({ length: n }, (_, i) => cost + (i % 5) * (cost / 50)),
    reviewed: n,
    firstPass: passed,
  };
}

const none: ArmEvidence = { crossed: 0, costs: [], reviewed: 0, firstPass: 0 };

function evidence(control: ArmEvidence, a: ArmEvidence, c: ArmEvidence): TrialEvidence {
  return { control, a, c };
}

const sum = (w: BandTrialState['weights']): number => w.control + w.a + w.c;

describe('the handoff band trial', () => {
  // Each row: the evidence a weekly run sees, and what it leaves the trial at.
  const table: readonly {
    name: string;
    from?: BandTrialState;
    evidence: TrialEvidence;
    looks: BandTrialState['looks'];
    harmed: BandTrialState['harmed'];
    declared: BandTrialState['declared'];
    weights?: Partial<BandTrialState['weights']>;
    /** Exact weights, when the rule sets them rather than a bootstrap. */
    exact?: BandTrialState['weights'];
  }[] = [
    {
      name: 'splits equally before any comparison reaches its first look',
      evidence: evidence(arm(90, 100, 0.8), arm(90, 60, 0.8), arm(90, 140, 0.8)),
      looks: { a: 0, c: 0 },
      harmed: [],
      declared: null,
      exact: EQUAL_BAND_WEIGHTS,
    },
    {
      name: 'weights by cost after the first look, never under the floor, and declares nothing on a thin gap',
      evidence: evidence(arm(100, 100, 0.8), arm(100, 100, 0.8), arm(100, 100, 0.8)),
      looks: { a: 1, c: 1 },
      harmed: [],
      declared: null,
    },
    {
      name: 'drops an arm that sends more work back in first review to 5%',
      evidence: evidence(arm(100, 100, 0.9), arm(100, 100, 0.5), arm(100, 100, 0.9)),
      looks: { a: 1, c: 1 },
      harmed: ['a'],
      declared: null,
      weights: { a: 0.05 },
    },
    {
      name: 'a first-pass rate 5 points under the control is not harm and is inside the 10-point margin',
      evidence: evidence(arm(100, 100, 0.85), arm(100, 100, 0.8), arm(100, 100, 0.85)),
      looks: { a: 1, c: 1 },
      harmed: [],
      declared: null,
    },
    {
      name: 'declares a clearly cheaper arm that is not worse in first review',
      evidence: evidence(arm(100, 100, 0.8), arm(100, 60, 0.8), arm(100, 100, 0.8)),
      looks: { a: 1, c: 1 },
      harmed: [],
      declared: 'a',
      exact: { control: 0, a: 1, c: 0 },
    },
    {
      name: 'does not declare a cheaper arm that is harmed',
      evidence: evidence(arm(100, 100, 0.9), arm(100, 60, 0.5), arm(100, 100, 0.9)),
      looks: { a: 1, c: 1 },
      harmed: ['a'],
      declared: null,
    },
    {
      name: 'takes no new look until the next fixed count is reached',
      from: { ...INITIAL_BAND_TRIAL, looks: { a: 1, c: 1 }, weights: EQUAL_BAND_WEIGHTS },
      evidence: evidence(arm(150, 100, 0.9), arm(150, 100, 0.4), arm(150, 100, 0.9)),
      looks: { a: 1, c: 1 },
      harmed: [],
      declared: null,
    },
    {
      name: 'keeps a declared arm at every task',
      from: {
        looks: { a: 1, c: 1 },
        harmed: [],
        declared: 'c',
        weights: { control: 0, a: 0, c: 1 },
      },
      evidence: evidence(arm(300, 100, 0.8), arm(300, 100, 0.8), arm(300, 100, 0.8)),
      looks: { a: 1, c: 1 },
      harmed: [],
      declared: 'c',
      exact: { control: 0, a: 0, c: 1 },
    },
    {
      name: 'an arm with no finished tasks yet keeps its floor',
      from: { ...INITIAL_BAND_TRIAL, looks: { a: 1, c: 0 }, weights: EQUAL_BAND_WEIGHTS },
      evidence: evidence(arm(150, 100, 0.8), arm(150, 80, 0.8), none),
      looks: { a: 1, c: 0 },
      harmed: [],
      declared: null,
    },
  ];

  it.each(table)('$name', (row) => {
    const next = advanceBandTrial(row.from ?? INITIAL_BAND_TRIAL, row.evidence, seeded(7));
    expect(next.looks).toEqual(row.looks);
    expect(next.harmed).toEqual(row.harmed);
    expect(next.declared).toBe(row.declared);
    expect(sum(next.weights)).toBeCloseTo(1, 9);
    if (row.exact) expect(next.weights).toEqual(row.exact);
    else if (next.declared === null && (next.looks.a > 0 || next.looks.c > 0)) {
      for (const [arm, w] of Object.entries(next.weights)) {
        const harmed = next.harmed.some((h) => h === arm);
        expect(w).toBeGreaterThanOrEqual(harmed ? 0.05 - 1e-9 : 0.1 - 1e-9);
      }
    }
    if (row.weights?.a !== undefined) expect(next.weights.a).toBeCloseTo(row.weights.a, 9);
  });

  it('draws the arm a uniform number falls in', () => {
    const w = { control: 0.5, a: 0.3, c: 0.2 };
    expect([0, 0.49, 0.5, 0.79, 0.8, 0.999].map((u) => drawArm(w, u))).toEqual([
      'control',
      'control',
      'a',
      'a',
      'c',
      'c',
    ]);
  });
});
