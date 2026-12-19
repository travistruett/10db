import { JudgeDecision, powersDecisions, type ProjectId } from '@10db/contracts';
import { getAccountRow, getJudgeConfig, getProject, type DbReader } from '@10db/db';
import type { Judge } from '../judge';
import type { Logger } from '../log';
import { chooseTaskAreas } from '../sizing';

/**
 * The areas for a task made with none: the judge's pick, else the project's fallback. The judge is asked only with
 * a Decisions account that answers directly: a plan login's one-shot session is too slow for a create.
 */
export function createTaskAreaPicker(deps: {
  readonly db: DbReader;
  readonly judge: Pick<Judge, 'off' | 'ready' | 'choose'>;
  readonly log: Logger;
}): (
  projectId: ProjectId,
  text: {
    readonly title: string;
    readonly description: string;
    readonly acceptanceCriteria: readonly string[];
  },
) => Promise<string[]> {
  const { db } = deps;
  return async (projectId, text) => {
    const accountId = getJudgeConfig(db).accountId;
    const direct = accountId !== null && powersDecisions(getAccountRow(db, accountId).kind);
    return await chooseTaskAreas(
      {
        judge: direct ? deps.judge : null,
        floor: () => getJudgeConfig(db).decisions[JudgeDecision.TaskArea].floor,
        log: deps.log,
      },
      getProject(db, projectId),
      text,
    );
  };
}
