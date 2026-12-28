import {
  ModelTier,
  RIGORS,
  StepRole,
  type CellSetting,
  type Effort,
  type KindDto,
  type ModelSetting,
  type PersonaId,
  type Rigor,
  type TaskKind,
} from '@10db/contracts';
import type { PlaybookOverrides } from '@10db/db';
import {
  DEFAULT_CELLS,
  DEFAULT_PICKS,
  DEFAULT_PROCESS,
  DEFAULT_ROWS,
  type FallbackRung,
  type RowProcess,
} from './playbook-defaults';
import { effortAbove, effortLevel } from './pools';
import { ROLE_DEFAULT } from './role-defaults';
import type { SizedRounds } from './sized-rounds';

/** The playbook overrides a task reads: its project's own, when it has any, and the global ones. */
export interface PlaybookScopes {
  readonly project: PlaybookOverrides | null;
  readonly global: PlaybookOverrides;
  /** The default review rounds sized from past runs; a row that sets its own rounds wins over them. */
  readonly sized?: SizedRounds;
}

/** What one step of a task asks of the router. */
export interface ResolvedStep {
  readonly role: StepRole;
  /** The persona the playbook names, or null for the role's own. */
  readonly personaId: PersonaId | null;
  /**
   * The cell's model setting, when a builder set it, and each kind override's; the router takes the strongest
   * result, the default pick's included.
   */
  readonly requirements: readonly ModelSetting[];
  /**
   * The tier of the playbook's default pick when no scope sets the cell's model: it runs at the step's effort,
   * by tier and never by score. Null when a builder's setting names the cell's model, or no cell describes it.
   */
  readonly defaultTier: ModelTier | null;
  /** The highest effort any of them fixes; null leaves it to the router. */
  readonly effort: Effort | null;
  /** The Intelligence Index score an `automatic` requirement routes at: the highest minimum a setting asks, else 0. */
  readonly need: number;
  /** The rung to run on when no profile has a score; null for a step no cell describes. */
  readonly fallback: FallbackRung | null;
  /** The cell names one model, so a retry never steps it up. */
  readonly pinned: boolean;
  /** A build step that writes the plan first, because the row plans in the Build session. */
  readonly plansFirst: boolean;
}

/**
 * The rung a step runs on when nothing is scored. A default asks no minimum, so a step a setting asks one of,
 * a builder's "at least" or a persona's minimum moved into the cell, takes the top of Capable and Frontier one
 * effort up.
 */
function fallbackFor(rung: FallbackRung | null, role: StepRole, need: number): FallbackRung | null {
  if (rung === null || need <= 0) return rung;
  const raised = effortAbove(ROLE_DEFAULT[role].effort);
  return {
    tier: ModelTier.Capable,
    top: true,
    effort: effortLevel(rung.effort) >= effortLevel(raised) ? rung.effort : raised,
  };
}

/**
 * The rung at the effort it runs on unscored: the cell's own, else the rung's, and never below a kind's, so a
 * kind that fixes an effort can only raise a step.
 */
function withEffort(
  rung: FallbackRung | null,
  cellEffort: Effort | null,
  kindEfforts: readonly (Effort | null)[],
): FallbackRung | null {
  if (rung === null) return null;
  return { ...rung, effort: strongest([cellEffort ?? rung.effort, ...kindEfforts]) ?? rung.effort };
}

const ROLES: readonly StepRole[] = Object.values(StepRole);

const scopesOf = (playbook: PlaybookScopes): PlaybookOverrides[] =>
  playbook.project === null ? [playbook.global] : [playbook.project, playbook.global];

/** The steps a rigor's row runs: the project's row, else the global one, else the default. */
export function rowSteps(rigor: Rigor, playbook: PlaybookScopes): readonly StepRole[] {
  for (const scope of scopesOf(playbook)) {
    const steps = scope.rows.find((r) => r.rigor === rigor)?.steps;
    if (steps) return steps;
  }
  return DEFAULT_ROWS[rigor];
}

/** A rigor's review rounds when no scope sets them: the sized ones, else the shipped default. */
export const defaultReviewRounds = (rigor: Rigor, playbook: PlaybookScopes): number =>
  playbook.sized?.[rigor] ?? DEFAULT_PROCESS[rigor].reviewRounds;

/** A rigor's review rounds, send-back fix, plan approval and how it ships, each from the project's row, else the global one, else the default. */
export function rowProcess(rigor: Rigor, playbook: PlaybookScopes): RowProcess {
  const rows = scopesOf(playbook).flatMap((scope) => scope.rows.filter((r) => r.rigor === rigor));
  const fallback = DEFAULT_PROCESS[rigor];
  return {
    reviewRounds:
      rows.find((r) => r.reviewRounds !== null)?.reviewRounds ??
      defaultReviewRounds(rigor, playbook),
    fixBy: rows.find((r) => r.fixBy !== null)?.fixBy ?? fallback.fixBy,
    approvesPlan: rows.find((r) => r.approvesPlan !== null)?.approvesPlan ?? fallback.approvesPlan,
    plansInBuild: rows.find((r) => r.plansInBuild !== null)?.plansInBuild ?? fallback.plansInBuild,
    ships: rows.find((r) => r.ships !== null)?.ships ?? fallback.ships,
  };
}

/**
 * Each field of the cell, from the project's cell, else the global one, else the default, and the default
 * pick's tier when no scope sets the model.
 */
function cellOf(
  rigor: Rigor,
  role: StepRole,
  playbook: PlaybookScopes,
): CellSetting & { readonly defaultTier: ModelTier | null } {
  const found = scopesOf(playbook).flatMap((scope) =>
    scope.cells.filter((c) => c.rigor === rigor && c.role === role),
  );
  const fallback = DEFAULT_CELLS[rigor][role];
  const model = found.find((c) => c.model !== null)?.model ?? null;
  return {
    personaId: found.find((c) => c.personaId !== null)?.personaId ?? fallback?.personaId ?? null,
    model,
    effort: found.find((c) => c.effort !== null)?.effort ?? fallback?.effort ?? null,
    defaultTier: model === null ? (DEFAULT_PICKS[rigor][role]?.tier ?? null) : null,
  };
}

const minimumOf = (model: ModelSetting | null | undefined): number | null =>
  model?.kind === 'automatic' ? (model.minimum ?? null) : null;

function strongest(efforts: readonly (Effort | null)[]): Effort | null {
  let best: Effort | null = null;
  for (const effort of efforts)
    if (effort !== null && (best === null || effortLevel(effort) > effortLevel(best)))
      best = effort;
  return best;
}

/**
 * The steps a task runs and what each asks of the router. The steps are the rigor's row plus those its
 * kinds add, in role order. A step's cell is the rigor's; a step only a kind added takes the cell of
 * the lowest stronger rigor that runs the role. A kind's override can only add a requirement or raise
 * the effort, so a kind never makes a step weaker than its cell.
 */
export function resolveSteps(input: {
  readonly rigor: Rigor;
  readonly taskKinds: readonly TaskKind[];
  readonly kinds: readonly KindDto[];
  readonly playbook: PlaybookScopes;
  /** Roles to run beyond the row's and the kinds': a step the runner adds once the work shows it needs one. */
  readonly addedRoles?: readonly StepRole[];
}): ResolvedStep[] {
  const { rigor, playbook } = input;
  // Where kinds disagree, the builder's order of kinds decides, not the order the task names them in.
  const own = input.kinds
    .filter((k) => input.taskKinds.some((tk) => tk.key === k.key))
    .sort((a, b) => a.position - b.position);
  const wanted = new Set<StepRole>([
    ...rowSteps(rigor, playbook),
    ...own.flatMap((k) => k.addsSteps),
    ...(input.addedRoles ?? []),
  ]);
  // A plan review judges a plan, so a row that gains one gains the plan too.
  if (wanted.has(StepRole.PlanReview)) wanted.add(StepRole.Plan);
  // The Build session plans first only where no separate plan is wanted: a plan review judges one, and
  // the builder approves one before the build.
  const process = rowProcess(rigor, playbook);
  const plansInBuild =
    process.plansInBuild && !process.approvesPlan && !wanted.has(StepRole.PlanReview);
  if (plansInBuild) wanted.delete(StepRole.Plan);
  const roles = ROLES.filter((role) => wanted.has(role));
  return roles.map((role): ResolvedStep => {
    const stronger = RIGORS.slice(RIGORS.indexOf(rigor));
    // No overridden row runs a role a kind added: 10db's own rows say which cell it takes.
    const cellRigor =
      stronger.find((r) => rowSteps(r, playbook).includes(role)) ??
      stronger.find((r) => DEFAULT_ROWS[r].includes(role)) ??
      rigor;
    const cell = cellOf(cellRigor, role, playbook);
    const overrides = own.flatMap((k) => k.overrides[role] ?? []);
    const requirements = [cell.model, ...overrides.map((o) => o.model)].filter(
      (m): m is ModelSetting => m !== null,
    );
    const need = Math.max(
      minimumOf(cell.model) ?? 0,
      ...overrides.map((o) => minimumOf(o.model) ?? 0),
    );
    const pick = DEFAULT_PICKS[cellRigor][role];
    const rung = pick ? { tier: pick.tier, top: false, effort: pick.effort } : null;
    return {
      role,
      personaId: overrides.find((o) => o.personaId !== null)?.personaId ?? cell.personaId,
      requirements:
        requirements.length > 0 || cell.defaultTier !== null
          ? requirements
          : [{ kind: 'automatic' }],
      defaultTier: cell.defaultTier,
      effort: strongest([cell.effort, ...overrides.map((o) => o.effort)]),
      need,
      fallback: withEffort(
        fallbackFor(rung, role, need),
        cell.effort,
        overrides.map((o) => o.effort),
      ),
      pinned: cell.model?.kind === 'model',
      plansFirst: plansInBuild && role === StepRole.Implement,
    };
  });
}
