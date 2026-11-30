import {
  Effort,
  FixBy,
  ModelTier,
  Rigor,
  Ships,
  StepRole,
  type CellSetting,
} from '@10db/contracts';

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

/** A tier and the effort to run its top model at. */
export interface TierAtEffort {
  readonly tier: ModelTier;
  readonly effort: Effort;
}

const at = (tier: ModelTier, effort: Effort): TierAtEffort => ({ tier, effort });
const sonnetHigh = at(ModelTier.Balanced, Effort.High);
const opusMedium = at(ModelTier.Capable, Effort.Medium);
const fableHigh = at(ModelTier.Frontier, Effort.High);

type RolePicks = Readonly<Partial<Record<StepRole, TierAtEffort>>>;

/**
 * The tier and effort each cell runs on, after Claude's model guide: Balanced (Sonnet) for everyday coding and
 * agentic work at high, its default effort; Capable (Opus) for complex autonomous work at medium, its default;
 * Frontier (Fable) only where Capable falls short. No score decides a default
 * (`decisions/2026-11-30-each-default-cell-names-a-tier-and-an-effort.md`).
 */
export const DEFAULT_PICKS: Readonly<Record<Rigor, RolePicks>> = {
  [Rigor.Light]: { [StepRole.Implement]: sonnetHigh },
  [Rigor.Standard]: { [StepRole.Implement]: sonnetHigh, [StepRole.Review]: sonnetHigh },
  [Rigor.Careful]: {
    [StepRole.Plan]: sonnetHigh,
    [StepRole.Implement]: sonnetHigh,
    [StepRole.Review]: opusMedium,
  },
  [Rigor.Critical]: {
    [StepRole.Plan]: opusMedium,
    [StepRole.PlanReview]: fableHigh,
    [StepRole.Implement]: opusMedium,
    [StepRole.Review]: fableHigh,
    [StepRole.Qa]: sonnetHigh,
  },
};

/**
 * The rungs a retry of a default pick climbs, weakest first: Sonnet at high, then Opus at medium, high and
 * xhigh, then Fable. A rung the account lacks the tier for runs the top of the next tier down, and a rung no
 * stronger than the step's model is passed over.
 */
export const DEFAULT_LADDER: readonly TierAtEffort[] = [
  sonnetHigh,
  opusMedium,
  at(ModelTier.Capable, Effort.High),
  at(ModelTier.Capable, Effort.XHigh),
  fableHigh,
  at(ModelTier.Frontier, Effort.XHigh),
  at(ModelTier.Frontier, Effort.Max),
];

type RoleCells = Readonly<Partial<Record<StepRole, CellSetting>>>;

function cellsOf(rigor: Rigor): RoleCells {
  const cells: Partial<Record<StepRole, CellSetting>> = {};
  for (const role of Object.values(StepRole)) {
    const pick = DEFAULT_PICKS[rigor][role];
    if (pick !== undefined)
      cells[role] = {
        personaId: null,
        model: { kind: 'tier', tier: pick.tier },
        effort: pick.effort,
      };
  }
  return cells;
}

/** The cells each rigor starts with, one for each role its row runs: the role's own persona and its default pick. */
export const DEFAULT_CELLS: Readonly<Record<Rigor, RoleCells>> = {
  [Rigor.Light]: cellsOf(Rigor.Light),
  [Rigor.Standard]: cellsOf(Rigor.Standard),
  [Rigor.Careful]: cellsOf(Rigor.Careful),
  [Rigor.Critical]: cellsOf(Rigor.Critical),
};

/**
 * The rung a cell runs on when no profile on the account has a score to route a builder's or a kind's setting
 * by: a tier, whether to take its top, and an effort.
 */
export interface FallbackRung {
  readonly tier: ModelTier;
  readonly top: boolean;
  readonly effort: Effort;
}

type RoleRungs = Readonly<Partial<Record<StepRole, FallbackRung>>>;

function rungsOf(rigor: Rigor): RoleRungs {
  const rungs: Partial<Record<StepRole, FallbackRung>> = {};
  for (const role of Object.values(StepRole)) {
    const pick = DEFAULT_PICKS[rigor][role];
    if (pick !== undefined) rungs[role] = { tier: pick.tier, top: false, effort: pick.effort };
  }
  return rungs;
}

/** The fallback rung of each cell in `DEFAULT_CELLS`: its default pick's tier and effort. */
export const FALLBACK_RUNG: Readonly<Record<Rigor, RoleRungs>> = {
  [Rigor.Light]: rungsOf(Rigor.Light),
  [Rigor.Standard]: rungsOf(Rigor.Standard),
  [Rigor.Careful]: rungsOf(Rigor.Careful),
  [Rigor.Critical]: rungsOf(Rigor.Critical),
};
