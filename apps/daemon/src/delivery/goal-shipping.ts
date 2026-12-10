import { kindsOfTask, Ships, type ProjectDto, type TaskDto } from '@10db/contracts';
import type { DbReader } from '@10db/db';
import { rowProcess } from '../routing';
import { playbookInputs } from '../team';
import type { GoalShipping } from './goal-batches';
import { taskTarget } from './landing';

/**
 * Reads the playbook and the kinds as they are now: a task shares a pull request when its effective
 * rigor's row ships with its goal and none of its kinds has its own copy, and ships with its goal when
 * it also has one. Computed at each start, so a resize or a kind change before the start takes effect.
 */
export function goalShipping(
  db: DbReader,
  project: Pick<ProjectDto, 'id' | 'baseBranch'>,
): GoalShipping {
  const { kinds, playbook } = playbookInputs(db, project.id);
  const groups = (task: TaskDto): boolean =>
    rowProcess(task.effectiveRigor, playbook).ships === Ships.WithGoal &&
    !kindsOfTask(task.kinds, kinds).some((kind) => kind.ownCopy);
  return {
    groups,
    ships: (task) => task.goalId !== null && task.goalId !== undefined && groups(task),
    target: (task) => taskTarget(project, task),
  };
}
