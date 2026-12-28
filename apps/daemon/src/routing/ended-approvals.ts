import { effectiveRigor, RIGORS, StepRole, type KindDto, type Rigor } from '@10db/contracts';
import { rowProcess, rowSteps, type PlaybookScopes } from './playbook';

/** What decides, in one scope, whether a task's plan waits for the builder's approval. */
export interface ApprovalSettings {
  readonly kinds: readonly KindDto[];
  readonly playbook: PlaybookScopes;
}

/** A way a task can come by its kinds: from one area, and by name. */
interface Holding {
  readonly area: string | null;
  readonly keys: readonly (string | null)[];
}

/** The rigor such a task runs at when its plan waits for the builder; null when nothing does. */
function waitsAt(own: Rigor, holding: Holding, settings: ApprovalSettings): Rigor | null {
  const { kinds, playbook } = settings;
  const held = kinds.filter(
    (k) =>
      holding.keys.includes(k.key) || (holding.area !== null && k.impliedBy.includes(holding.area)),
  );
  const rigor = effectiveRigor({ rigor: own, projectDefault: own, taskKinds: held, kinds });
  if (!rowProcess(rigor, playbook).approvesPlan) return null;
  const steps = [...rowSteps(rigor, playbook), ...held.flatMap((k) => k.addsSteps)];
  // A plan review brings the plan it judges.
  return steps.includes(StepRole.Plan) || steps.includes(StepRole.PlanReview) ? rigor : null;
}

/**
 * The rigors at which some task's plan waits for the builder under `before` and no longer would under `after`,
 * whatever the task's own rigor and kinds. Two kinds are enough to try: one sets the rigor a task runs at and one
 * adds the plan, and any other only raises the rigor, which trying every rigor covers.
 */
export function endedApprovals(before: ApprovalSettings, after: ApprovalSettings): Rigor[] {
  const known = [...before.kinds, ...after.kinds];
  const keys = [null, ...new Set(known.map((k) => k.key))];
  const areas = [...new Set(known.flatMap((k) => k.impliedBy))];
  const holdings: Holding[] = [
    ...keys.flatMap((one, i) => keys.slice(i).map((other) => ({ area: null, keys: [one, other] }))),
    ...areas.flatMap((area) => keys.map((key) => ({ area, keys: [key] }))),
  ];
  const ended = RIGORS.flatMap((own) =>
    holdings.flatMap((holding) => {
      const rigor = waitsAt(own, holding, before);
      return rigor !== null && waitsAt(own, holding, after) === null ? [rigor] : [];
    }),
  );
  return [...new Set(ended)];
}
