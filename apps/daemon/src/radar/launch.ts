import {
  Effort,
  InvalidError,
  ModelTier,
  StepRole,
  isModelTier,
  type AccountId,
  type ProjectId,
} from '@10db/contracts';
import { getAccountRow, getProject, listAccountModels, type DbReader } from '@10db/db';
import type { Launcher } from '../environment';
import { chooseModel } from '../routing';
import type { ShapeAccess, ShapeLaunch } from '../shape';
import { routingInputs } from '../team';

/** The tiers a run may use, best first: research is not the Efficient tier's work. */
const TIERS = [ModelTier.Capable, ModelTier.Balanced] as const;

/**
 * What a Radar run launches on: the account the run names, else the project's, at a capable tier, by the tier's default and never by
 * score, at medium effort, in the project's checkout.
 */
export function createRadarLaunch(deps: {
  readonly db: DbReader;
  readonly launcher: Pick<Launcher, 'session'>;
  /** Where a session may read: the checkout and what no session reads. */
  readonly access: (projectId: ProjectId) => Omit<ShapeAccess, 'filesDir'>;
}): (projectId: ProjectId, accountId: AccountId | null) => ShapeLaunch {
  return (projectId, accountId) => {
    const project = getProject(deps.db, projectId);
    const row = getAccountRow(deps.db, accountId ?? project.accountId);
    for (const tier of TIERS) {
      const choice = chooseModel({
        ...routingInputs(deps.db, project),
        def: { role: StepRole.Plan, need: 0 },
        requirements: [{ kind: 'automatic' }],
        effort: Effort.Medium,
        fallback: null,
        pinned: false,
        task: { modelSetting: { kind: 'tier', tier }, effortPin: Effort.Medium },
        project,
        byScore: false,
      });
      if (isModelTier(choice.model)) continue;
      const session = deps.launcher.session(row, choice.model, listAccountModels(deps.db, row.id));
      return {
        cwd: project.repoPath,
        model: session.model,
        modelId: choice.model,
        effort: choice.effort,
        env: session.env,
        account: session.expect,
        access: deps.access(projectId),
        agentModels: [],
      };
    }
    throw new InvalidError(`${row.label} offers no model to research with.`);
  };
}
