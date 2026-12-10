import {
  BatchState,
  WorkspaceMode,
  type BatchDto,
  type LandingTarget,
  type TaskDto,
  type TaskId,
} from '@10db/contracts';
import { groupByDependency } from './grouping';
import { batchLanding, same } from './landing';
import { batchPlacement } from './placement';

/**
 * What decides whether a task shares a pull request, which the caller reads from the playbook and the
 * kinds: `groups` is true for a task whose row ships with others and none of whose kinds has its own
 * copy; `ships` is true for such a task that also has a goal, so a later start can join the goal's open
 * batch; `target` is where the task lands.
 */
export interface GoalShipping {
  groups(task: TaskDto): boolean;
  ships(task: TaskDto): boolean;
  target(task: TaskDto): LandingTarget;
}

/** An open batch of the project and the tasks it holds. */
export interface OpenGoalBatch<B extends Pick<BatchDto, 'state' | 'worktreePath'> & LandingBatch> {
  readonly batch: B;
  readonly tasks: readonly TaskDto[];
}

type LandingBatch = Pick<BatchDto, 'baseBranch' | 'autoMerge'>;

/** A task in a Shape landing group keeps that group's rule for where it ships. */
const inLandingGroup = (task: TaskDto): boolean =>
  task.landingGroupId !== null && task.landingGroupId !== undefined;

/**
 * The links that put the tasks of one start in a shared batch, as pairs for `groupByDependency`,
 * whatever their goals or areas. A dependency chain shares as one, and only when each of its tasks
 * groups and none is in a landing group, so a task that ships alone takes no unrelated task along. Each
 * such chain is linked to the first earlier one that lands the same way: chains that land differently
 * stay apart, so sharing a batch never refuses a start.
 */
export function startPairs(
  tasks: readonly TaskDto[],
  shipping: GoalShipping,
): (readonly [TaskId, TaskId])[] {
  const pairs: (readonly [TaskId, TaskId])[] = [];
  const firstOf: { id: TaskId; target: LandingTarget }[] = [];
  for (const chain of groupByDependency(tasks)) {
    const [head] = chain.tasks;
    if (head === undefined) continue;
    if (!chain.tasks.every((t) => shipping.groups(t) && !inLandingGroup(t))) continue;
    const target = shipping.target(head);
    const first = firstOf.find((f) => same(f.target, target));
    if (first === undefined) firstOf.push({ id: head.id, target });
    else pairs.push([head.id, first.id]);
  }
  return pairs;
}

/**
 * The open batch a task started later joins, or null to start its own. The batch must be a copy that
 * is open (not cutting, shipping or failed), hold a task of the same goal, hold only tasks that ship
 * with their goal, and land the way the task does. A task in a landing group keeps that group's rule.
 */
export function goalJoin<B extends Pick<BatchDto, 'state' | 'worktreePath'> & LandingBatch>(
  task: TaskDto,
  open: readonly OpenGoalBatch<B>[],
  shipping: GoalShipping,
): B | null {
  if (!shipping.ships(task)) return null;
  if (inLandingGroup(task)) return null;
  const target = shipping.target(task);
  const found = open.find(
    ({ batch, tasks }) =>
      batch.state === BatchState.Open &&
      batchPlacement(batch) === WorkspaceMode.Worktree &&
      same(batchLanding(batch), target) &&
      tasks.every((t) => shipping.ships(t)) &&
      tasks.some((t) => t.goalId === task.goalId),
  );
  return found?.batch ?? null;
}
