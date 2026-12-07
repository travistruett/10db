import {
  InvalidError,
  requireProjectHarness,
  type AccountId,
  type Effort,
  type ProjectId,
} from '@10db/contracts';
import { getAccountRow, getProject, listAccountModels, type DbReader } from '@10db/db';
import type { Launcher } from '../environment';
import type { ShapeAccess, ShapeLaunch } from '../shape';
import { conversationRun } from '../team';

/**
 * What a Radar run launches on: the account the run names, else the project's, on the model and effort the run
 * asks for, else the account's default for a chat (the Balanced tier's top model), in the project's checkout.
 */
export function createRadarLaunch(deps: {
  readonly db: DbReader;
  readonly launcher: Pick<Launcher, 'session'>;
  /** Where a session may read: the checkout and what no session reads. */
  readonly access: (projectId: ProjectId) => Omit<ShapeAccess, 'filesDir'>;
}): (projectId: ProjectId, accountId: AccountId | null, pick: RadarPick) => ShapeLaunch {
  return (projectId, accountId, pick) => {
    const project = getProject(deps.db, projectId);
    const row = getAccountRow(deps.db, accountId ?? project.accountId);
    const run = conversationRun(
      deps.db,
      accountId === null ? project : { ...project, accountId },
      pick.model,
      pick.effort,
    );
    if (run === undefined) throw new InvalidError(`${row.label} offers no model to research with.`);
    const harness = requireProjectHarness(project, row);
    const session = deps.launcher.session(
      row,
      harness,
      run.model,
      listAccountModels(deps.db, row.id),
    );
    return {
      cwd: project.repoPath,
      model: session.model,
      modelId: run.model,
      effort: run.effort,
      env: session.env,
      account: session.expect,
      access: deps.access(projectId),
      agentModels: [],
    };
  };
}

/** The model and effort a run asks for; null is the default. */
export interface RadarPick {
  readonly model: string | null;
  readonly effort: Effort | null;
}
