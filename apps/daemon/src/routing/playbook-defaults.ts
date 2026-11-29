import {
  Effort,
  FixBy,
  ModelTier,
  Rigor,
  Ships,
  StepRole,
  type CellSetting,
} from '@10db/contracts';
import { effortAbove } from './pools';
import { ROLE_DEFAULT } from './role-defaults';

/** The steps each rigor runs, until a scope overrides them. */
export const DEFAULT_ROWS: Readonly<Record<Rigor, readonly StepRole[]>> = {
  [Rigor.Light]: [StepRole.Implement],
  [Rigor.Standard]: [StepRole.Implement, StepRole.Review],
  [Rigor.Careful]: [StepRole.Plan, StepRole.Implement, StepRole.Review],
  [Rigor.Critical]: [
    StepRole.Plan,
    StepRole.PlanReview,
    StepRole.Implement,
    StepRole.Review,
    StepRole.Qa,
  ],
};

/** How a rigor's reviewing steps and send-backs run, until a scope overrides it. */
export interface RowProcess {
  readonly reviewRounds: number;
  readonly fixBy: FixBy;
  readonly approvesPlan: boolean;
  /** Whether the Build session writes the plan first instead of a separate Plan step (see `resolveSteps`). */
  readonly plansInBuild: boolean;
  /** Whether tasks of one goal at this rigor ship as one pull request. */
  readonly ships: Ships;
}

/**
 * The process each rigor starts with. Every rigor plans in a separate Plan step until an eval against the
 * saved baseline shows planning in the Build session holds up.
 */
export const DEFAULT_PROCESS: Readonly<Record<Rigor, RowProcess>> = {
  [Rigor.Light]: {
    reviewRounds: 1,
    fixBy: FixBy.Resumed,
    approvesPlan: false,
    plansInBuild: false,
    ships: Ships.WithGoal,
  },
  [Rigor.Standard]: {
    reviewRounds: 1,
    fixBy: FixBy.Resumed,
    approvesPlan: false,
    plansInBuild: false,
    ships: Ships.WithGoal,
  },
  [Rigor.Careful]: {
    reviewRounds: 2,
    fixBy: FixBy.Fresh,
    approvesPlan: false,
    plansInBuild: false,
    ships: Ships.Alone,
  },
  [Rigor.Critical]: {
    reviewRounds: 2,
    fixBy: FixBy.Fresh,
    approvesPlan: true,
    plansInBuild: false,
    ships: Ships.Alone,
  },
};

/**
 * The role's own persona, the effort, and the cheapest model that scores at least `minimum` on the
 * Intelligence Index at that effort. The minimums below are 10db's own thresholds, not data from the index.
 * A default never names an effort above high: extra effort is not a stand-in for a bigger model, so a step
 * that needs more climbs to a stronger model, and only an escalation reaches xhigh or max.
 */
const atLeast = (minimum: number, effort: Effort): CellSetting => ({
  personaId: null,
  model: { kind: 'automatic', minimum },
  effort,
});

type RoleCells = Readonly<Partial<Record<StepRole, CellSetting>>>;

/**
 * The cells each rigor starts with: one for each role its row runs. Standard runs at medium effort on a
 * minimum a Balanced model reaches there, as a trial of Claude's guidance that repeated agent work belongs on
 * the Balanced tier at medium (`decisions/2026-11-29-the-playbooks-default-picks-follow-claudes-effort-guidance.md`).
 */
export const DEFAULT_CELLS: Readonly<Record<Rigor, RoleCells>> = {
  [Rigor.Light]: { [StepRole.Implement]: atLeast(28, Effort.Medium) },
  [Rigor.Standard]: {
    [StepRole.Implement]: atLeast(32, Effort.Medium),
    [StepRole.Review]: atLeast(32, Effort.Medium),
  },
  [Rigor.Careful]: {
    [StepRole.Plan]: atLeast(45, Effort.Medium),
    [StepRole.Implement]: atLeast(45, Effort.Medium),
    [StepRole.Review]: atLeast(48, Effort.Medium),
  },
  [Rigor.Critical]: {
    [StepRole.Plan]: atLeast(50, Effort.Medium),
    [StepRole.PlanReview]: atLeast(52, Effort.High),
    [StepRole.Implement]: atLeast(50, Effort.Medium),
    [StepRole.Review]: atLeast(52, Effort.High),
    [StepRole.Qa]: atLeast(35, Effort.Medium),
  },
};

/** The rung a cell runs on when no profile on the account has a score: a tier, whether to take its top, and an effort. */
export interface FallbackRung {
  readonly tier: ModelTier;
  readonly top: boolean;
  readonly effort: Effort;
}

type RoleRungs = Readonly<Partial<Record<StepRole, FallbackRung>>>;

/**
 * Light and Standard run the role's default tier and effort; Careful the same one effort up; Critical
 * the top of Capable and Frontier together, one effort up. The role defaults are one effort lower than the
 * rungs once ran, so no rung reaches xhigh.
 */
function fallbackFor(rigor: Rigor, role: StepRole): FallbackRung {
  const base = ROLE_DEFAULT[role];
  switch (rigor) {
    case Rigor.Light:
    case Rigor.Standard:
      return { tier: base.tier, top: false, effort: base.effort };
    case Rigor.Careful:
      return { tier: base.tier, top: false, effort: effortAbove(base.effort) };
    case Rigor.Critical:
      return { tier: ModelTier.Capable, top: true, effort: effortAbove(base.effort) };
  }
}

function rungsOf(rigor: Rigor): RoleRungs {
  const rungs: Partial<Record<StepRole, FallbackRung>> = {};
  for (const role of Object.values(StepRole))
    if (DEFAULT_CELLS[rigor][role] !== undefined) rungs[role] = fallbackFor(rigor, role);
  return rungs;
}

/** The fallback rung of each cell in `DEFAULT_CELLS`. */
export const FALLBACK_RUNG: Readonly<Record<Rigor, RoleRungs>> = {
  [Rigor.Light]: rungsOf(Rigor.Light),
  [Rigor.Standard]: rungsOf(Rigor.Standard),
  [Rigor.Careful]: rungsOf(Rigor.Careful),
  [Rigor.Critical]: rungsOf(Rigor.Critical),
};
