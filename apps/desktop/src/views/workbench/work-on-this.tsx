import { passHoldsTasks, type GoalId, type ProjectViewDto } from '@10db/contracts';
import { Button } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { useGoalPassPages, useLivePass } from '../../daemon/pass-queries';
import { useTasks } from '../../daemon/queries';
import { goalReadyForPass } from './start-pass-rules';

export interface WorkOnThisProps {
  readonly project: ProjectViewDto;
  readonly goalId: GoalId;
}

/**
 * A goal page's way into the Workbench for its goal (spec §4.2): shown once its tasks committed in a
 * page and its UI work is done or nearly so. The Workbench ticks those pages and links them to the goal.
 */
export function WorkOnThis({ project, goalId }: WorkOnThisProps) {
  const tasks = useTasks(project.id, { goalId });
  const goalTasks = (tasks.data ?? []).filter((t) => t.goalId === goalId);
  // It waits while the project's pass holds pages; the pages a goal's commits touched are a git read,
  // asked for only once it could show.
  const live = useLivePass(project.id);
  const passHolding = live.data != null && passHoldsTasks(live.data.pass.state);
  const ready = live.isSuccess && !passHolding && goalReadyForPass(goalTasks, project.areas);
  const passPages = useGoalPassPages(ready ? goalId : null);
  if (!ready || passPages.data === undefined || passPages.data.pages.length === 0) return null;
  return (
    <Button
      variant="default"
      size="sm"
      renderRoot={(props) => <Link {...props} to="/workbench" search={{ goal: goalId }} />}
    >
      Work on This
    </Button>
  );
}
