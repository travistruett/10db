import { z } from 'zod';
import { HandoffArm, type BandArmName } from './handoff';

/** The arms a learning project's new tasks are split among, control first. */
export const TRIAL_ARMS = [HandoffArm.Control, HandoffArm.A, HandoffArm.C] as const;

/** The arms compared with the control, each in its own comparison. */
export const CHALLENGER_ARMS = [HandoffArm.A, HandoffArm.C] as const;
export type ChallengerArm = (typeof CHALLENGER_ARMS)[number];

/** The context size whose first crossing makes a task count, and after which its cost is measured. */
export const BAND_TRIAL_CROSSING_LINE = 200_000;

/** Crossing workstreams (both arms of a comparison, together) at which that comparison is looked at. */
export const BAND_TRIAL_LOOKS = [200, 400, 600] as const;

/** The smallest share any arm that shows no harm keeps, so a bad start cannot shut it out for good. */
export const BAND_WEIGHT_FLOOR = 0.1;

/** The share of new tasks an arm that shows harm to first-pass review keeps. */
export const BAND_HARM_WEIGHT = 0.05;

/** An arm is no worse than the control when its first-pass rate is not lower by more than this. */
export const NON_INFERIORITY_MARGIN = 0.1;

/** One-sided 95%: how many standard errors a first-pass difference must clear to count. */
const Z_ONE_SIDED = 1.645;

/** How surely an arm must cost less than the control, over the bootstrap, to be declared. */
export const DECLARE_CONFIDENCE = 0.975;

const BOOTSTRAP_DRAWS = 1000;

/** What one arm's finished tasks showed. `costs` holds each crossing task's post-crossing weighted tokens. */
export interface ArmEvidence {
  /** Finished tasks whose context crossed the first line: the unit a look counts. */
  readonly crossed: number;
  readonly costs: readonly number[];
  /** Finished tasks with a first review verdict, and how many of them it did not send back. */
  readonly reviewed: number;
  readonly firstPass: number;
}

export type TrialEvidence = Readonly<Record<BandArmName, ArmEvidence>>;

/** What the trial has settled so far; stored between weekly runs. */
export const BandTrialState = z.object({
  /** Looks taken per comparison, 0 to 3. */
  looks: z.object({ a: z.int().min(0).max(3), c: z.int().min(0).max(3) }),
  /** Arms that showed harm to first-pass review. */
  harmed: z.array(z.enum(['a', 'c'])),
  /** The arm declared the winner, or null while none is. */
  declared: z.enum(['control', 'a', 'c']).nullable(),
  weights: z.object({ control: z.number(), a: z.number(), c: z.number() }),
});
export type BandTrialState = z.infer<typeof BandTrialState>;

export const EQUAL_BAND_WEIGHTS: BandTrialState['weights'] = {
  control: 1 / 3,
  a: 1 / 3,
  c: 1 / 3,
};

export const INITIAL_BAND_TRIAL: BandTrialState = {
  looks: { a: 0, c: 0 },
  harmed: [],
  declared: null,
  weights: EQUAL_BAND_WEIGHTS,
};

/** The arm a uniform draw `u` in [0, 1) picks under `weights`. */
export function drawArm(weights: BandTrialState['weights'], u: number): BandArmName {
  let acc = 0;
  for (const arm of TRIAL_ARMS) {
    acc += weights[arm];
    if (u < acc) return arm;
  }
  return HandoffArm.Control;
}

const mean = (xs: readonly number[]): number =>
  xs.length === 0 ? Number.POSITIVE_INFINITY : xs.reduce((a, b) => a + b, 0) / xs.length;

function resampledMean(xs: readonly number[], rng: () => number): number {
  if (xs.length === 0) return Number.POSITIVE_INFINITY;
  let sum = 0;
  for (const _ of xs) sum += xs[Math.floor(rng() * xs.length)] ?? 0;
  return sum / xs.length;
}

/** Smoothed first-pass rate, so an arm with all or none passing still has a spread. */
const rate = (e: ArmEvidence): number => (e.firstPass + 1) / (e.reviewed + 2);

function difference(arm: ArmEvidence, control: ArmEvidence): { diff: number; se: number } {
  const pa = rate(arm);
  const pc = rate(control);
  const se = Math.sqrt(
    (pa * (1 - pa)) / (arm.reviewed + 2) + (pc * (1 - pc)) / (control.reviewed + 2),
  );
  return { diff: pa - pc, se };
}

/** The arm's first-pass rate is worse than the control's, with confidence. */
export function showsHarm(arm: ArmEvidence, control: ArmEvidence): boolean {
  const { diff, se } = difference(arm, control);
  return -diff - Z_ONE_SIDED * se > 0;
}

/** The arm's first-pass rate is no more than the margin below the control's, with confidence. */
export function isNonInferior(arm: ArmEvidence, control: ArmEvidence): boolean {
  const { diff, se } = difference(arm, control);
  return diff - Z_ONE_SIDED * se > -NON_INFERIORITY_MARGIN;
}

/** The highest look a comparison's crossing workstreams have reached, 0 to 3. */
export function lookReached(crossingWorkstreams: number): number {
  return BAND_TRIAL_LOOKS.filter((n) => crossingWorkstreams >= n).length;
}

/** How often each arm has the lowest mean cost over the bootstrap, among `among`. */
function bestShares(
  evidence: TrialEvidence,
  among: readonly BandArmName[],
  rng: () => number,
): Record<BandArmName, number> {
  const wins: Record<BandArmName, number> = { control: 0, a: 0, c: 0 };
  const contenders = among.filter((arm) => evidence[arm].costs.length > 0);
  if (contenders.length === 0) return wins;
  for (let i = 0; i < BOOTSTRAP_DRAWS; i += 1) {
    let best = contenders[0] ?? HandoffArm.Control;
    let bestCost = Number.POSITIVE_INFINITY;
    for (const arm of contenders) {
      const cost = resampledMean(evidence[arm].costs, rng);
      if (cost < bestCost) {
        best = arm;
        bestCost = cost;
      }
    }
    wins[best] += 1;
  }
  return {
    control: wins.control / BOOTSTRAP_DRAWS,
    a: wins.a / BOOTSTRAP_DRAWS,
    c: wins.c / BOOTSTRAP_DRAWS,
  };
}

/** How often `arm` costs less than the control over the bootstrap. */
function cheaperThanControl(arm: ArmEvidence, control: ArmEvidence, rng: () => number): number {
  if (arm.costs.length === 0 || control.costs.length === 0) return 0;
  let wins = 0;
  for (let i = 0; i < BOOTSTRAP_DRAWS; i += 1)
    if (resampledMean(arm.costs, rng) < resampledMean(control.costs, rng)) wins += 1;
  return wins / BOOTSTRAP_DRAWS;
}

/**
 * Where the trial stands after a weekly run: the looks each comparison has reached, the arms that
 * showed harm, the arm declared (a non-inferior arm that costs less than the control, the cheaper of two),
 * and the share of new tasks each arm gets.
 *
 * Until a comparison reaches its first look the split is equal. After it, arms are weighted by how often
 * each has the lowest bootstrap cost (Thompson sampling), no arm that shows no harm below
 * {@link BAND_WEIGHT_FLOOR}, a harmed arm at {@link BAND_HARM_WEIGHT}. A declared arm takes every task.
 * Harm and a declaration are judged only at a look, so the test is not run on every glance at the data.
 */
export function advanceBandTrial(
  previous: BandTrialState,
  evidence: TrialEvidence,
  rng: () => number,
): BandTrialState {
  if (previous.declared !== null) {
    return { ...previous, weights: only(previous.declared) };
  }
  const looks = { ...previous.looks };
  const harmed = new Set(previous.harmed);
  const qualifying: ChallengerArm[] = [];
  for (const arm of CHALLENGER_ARMS) {
    const reached = lookReached(evidence[arm].crossed + evidence.control.crossed);
    if (reached <= looks[arm]) continue;
    looks[arm] = reached;
    if (showsHarm(evidence[arm], evidence.control)) harmed.add(arm);
    else if (
      !harmed.has(arm) &&
      isNonInferior(evidence[arm], evidence.control) &&
      cheaperThanControl(evidence[arm], evidence.control, rng) >= DECLARE_CONFIDENCE
    )
      qualifying.push(arm);
  }
  const winner =
    qualifying.toSorted((x, y) => mean(evidence[x].costs) - mean(evidence[y].costs))[0] ?? null;
  const harmedList = CHALLENGER_ARMS.filter((arm) => harmed.has(arm));
  const next = { looks, harmed: harmedList, declared: winner };
  if (winner !== null) return { ...next, weights: only(winner) };
  if (looks.a === 0 && looks.c === 0) return { ...next, weights: EQUAL_BAND_WEIGHTS };

  const live = TRIAL_ARMS.filter((arm) => arm === HandoffArm.Control || !harmed.has(arm));
  const won = bestShares(evidence, live, rng);
  const noData = won.control + won.a + won.c === 0;
  const spare = 1 - BAND_HARM_WEIGHT * harmedList.length - BAND_WEIGHT_FLOOR * live.length;
  const weights = { control: 0, a: 0, c: 0 };
  for (const arm of TRIAL_ARMS)
    weights[arm] = live.includes(arm)
      ? BAND_WEIGHT_FLOOR + spare * (noData ? 1 / live.length : won[arm])
      : BAND_HARM_WEIGHT;
  return { ...next, weights };
}

function only(arm: BandArmName): BandTrialState['weights'] {
  return { control: 0, a: 0, c: 0, ...{ [arm]: 1 } };
}

/** What the Settings › Lanes line shows for one arm. */
export const BandTrialArmView = z.object({
  arm: z.enum(['control', 'a', 'c']),
  /** Its share of new tasks on a learning project, 0 to 1. */
  share: z.number(),
  /** Finished tasks whose context crossed the first line. */
  crossed: z.int().min(0),
  /** Mean weighted tokens spent after the crossing, per finished task; null with none. */
  costPerTask: z.number().nullable(),
  /** Share of finished tasks whose first review did not send the work back; null with none. */
  firstPassRate: z.number().nullable(),
  /** `cant_tell` until a look decides. */
  verdict: z.enum(['cant_tell', 'harm', 'declared']),
});
export type BandTrialArmView = z.infer<typeof BandTrialArmView>;

export const BandTrialView = z.object({
  arms: z.array(BandTrialArmView),
  /** Looks taken in the a and c comparisons, 0 to 3 of the 3 fixed looks. */
  looks: z.object({ a: z.int(), c: z.int() }),
});
export type BandTrialView = z.infer<typeof BandTrialView>;

export function bandTrialView(state: BandTrialState, evidence: TrialEvidence): BandTrialView {
  return {
    arms: TRIAL_ARMS.map((arm) => ({
      arm,
      share: state.weights[arm],
      crossed: evidence[arm].crossed,
      costPerTask: evidence[arm].costs.length === 0 ? null : mean(evidence[arm].costs),
      firstPassRate:
        evidence[arm].reviewed === 0 ? null : evidence[arm].firstPass / evidence[arm].reviewed,
      verdict:
        state.declared === arm
          ? 'declared'
          : arm !== 'control' && state.harmed.includes(arm)
            ? 'harm'
            : 'cant_tell',
    })),
    looks: state.looks,
  };
}
