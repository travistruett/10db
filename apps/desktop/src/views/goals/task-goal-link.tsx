import type { TaskDto } from '@10db/contracts';
import { Anchor } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { useGoals } from '../../daemon/goal-queries';
import { BriefRow } from '../board/brief-row';

/** The goal a task belongs to, as a row of its Brief that links to the goal's page; nothing for a task in none. */
export function TaskGoalLink({ task }: { readonly task: Pick<TaskDto, 'goalId' | 'projectId'> }) {
  const goals = useGoals(task.goalId == null ? null : task.projectId);
  const goal = goals.data?.goals.find((g) => g.goal.id === task.goalId)?.goal;
  if (goal === undefined) return null;
  return (
    <BriefRow
      label="Goal"
      value={
        <Anchor
          size="sm"
          renderRoot={(props) => <Link {...props} to="/goals" search={{ goal: goal.id }} />}
        >
          {goal.title}
        </Anchor>
      }
    />
  );
}
