import type { GoalId, TaskDto, TaskId } from '@10db/contracts';

export interface GoalRuns {
  /** The goal's title over the first card of each run. */
  readonly labels: ReadonlyMap<TaskId, string>;
  /** The cards that follow a run and are in none, set apart so the label above does not seem to cover them. */
  readonly after: ReadonlySet<TaskId>;
}

/**
 * The runs of neighbours in a column that serve one goal. The builder's order is never changed to make a run,
 * and a lone card gets no label: its drawer names its goal.
 */
export function goalRuns(
  tasks: readonly Pick<TaskDto, 'id' | 'goalId'>[],
  goalTitles: ReadonlyMap<GoalId, string>,
): GoalRuns {
  const labels = new Map<TaskId, string>();
  const after = new Set<TaskId>();
  let open: GoalId | null = null;
  let inRun = false;
  tasks.forEach((task, i) => {
    const goal = task.goalId ?? null;
    if (goal === null || goal !== open) {
      const title =
        goal !== null && tasks[i + 1]?.goalId === goal ? goalTitles.get(goal) : undefined;
      if (title !== undefined) labels.set(task.id, title);
      else if (inRun) after.add(task.id);
      inRun = title !== undefined;
    }
    open = goal;
  });
  return { labels, after };
}
