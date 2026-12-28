import {
  Effort,
  InvalidError,
  ModelTier,
  type AccountId,
  type ProjectId,
  projectHarness,
} from '@10db/contracts';
import { getAccountRow, getProject, listAccountModels, type DbReader } from '@10db/db';
import type { Launcher } from '../environment';
import type { ReporterLaunch } from '../linear';
import { tierDefaultChoice } from '../team';

/**
 * What a Linear reporter's session launches on: the given account (the project's own, or the one standing in
 * for it while that one has no Linear) at its Efficient tier, by the tier's
 * default and never by score, at low effort. The reporter writes a few comments from facts it is handed, so a
 * cheap quick model is enough, as it is for naming areas.
 */
export function createReporterLaunch(deps: {
  readonly db: DbReader;
  readonly launcher: Pick<Launcher, 'session'>;
}): (projectId: ProjectId, accountId: AccountId) => ReporterLaunch {
  return (projectId, accountId) => {
    const project = getProject(deps.db, projectId);
    const row = getAccountRow(deps.db, accountId);
    // The harness the project runs on the account the run goes out on.
    const harness = projectHarness(project, row);
    // The models of the account the run goes out on, which is not the project's own when that one has no Linear.
    const on = { accountId, harness };
    const choice = tierDefaultChoice(deps.db, on, ModelTier.Efficient, Effort.Low, project);
    if (choice === null)
      throw new InvalidError(`${row.label} offers no model to report to Linear with.`);
    const session = deps.launcher.session(
      row,
      harness,
      choice.model,
      listAccountModels(deps.db, row.id),
    );
    return {
      cwd: project.repoPath,
      model: session.model,
      modelId: choice.model,
      effort: choice.effort,
      env: session.env,
      account: session.expect,
    };
  };
}
