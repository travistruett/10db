import {
  GoalStatus,
  type GoalListDto,
  type GoalSummaryDto,
  type ProjectViewDto,
} from '@10db/contracts';
import { Box } from '@mantine/core';
import { useState } from 'react';
import { useNow } from '../../shell/relative';
import { GoalRow } from './goal-row';
import { GOAL_STATUS_LOOK } from '../board/goal-status';
import { goalDetails, goalStatusWord, groupGoals, verdictLine } from './goal-status';
import { shortAgo } from './short-ago';
import { goalBar } from './factory-summary';
import { StackedBar } from './stacked-bar';

/** "3 new since 3h ago", when the goal has items in its window: the row's hover card says it whole. */
function newsOf(summary: GoalSummaryDto, now: number): string | undefined {
  if (summary.newItems === 0) return undefined;
  const since = summary.digest.since;
  return since === null
    ? `${String(summary.newItems)} new`
    : `${String(summary.newItems)} new since ${shortAgo(since, now)}`;
}

/**
 * The project's goals as one list: open goals in status order, then the done ones behind one collapsed
 * line. Each goal's row opens its page. Work in no goal is listed under the goals, in its project's row.
 */
export function GoalList({
  project,
  list,
}: {
  readonly project: ProjectViewDto;
  readonly list: GoalListDto;
}) {
  const now = useNow();
  const [doneShown, setDoneShown] = useState(false);
  const { open: goals, done } = groupGoals(list.goals);

  function goalRow(summary: GoalSummaryDto) {
    const id = summary.goal.id;
    const news = newsOf(summary, now);
    const { merged, total } = summary.digest.progress;
    return (
      <GoalRow
        key={id}
        goalId={id}
        title={summary.goal.title}
        status={goalStatusWord(summary.digest)}
        waitsOnYou={summary.digest.status === GoalStatus.WaitingOnYou}
        // A goal that has not started has nothing merged to count.
        {...(summary.digest.status === GoalStatus.NotStarted
          ? {}
          : { count: `${String(merged)}/${String(total)}` })}
        {...(summary.newItems === 0 ? {} : { news: `${String(summary.newItems)} new` })}
        details={[...goalDetails(summary.digest), ...(news === undefined ? [] : [news])]}
        label={[summary.goal.title, verdictLine(summary.digest), news]
          .filter((part) => part !== undefined)
          .join(' ')}
        color={GOAL_STATUS_LOOK[summary.digest.status].color}
        bar={<StackedBar counts={goalBar(summary.digest.progress)} size="sm" tips={false} />}
      />
    );
  }

  return (
    <Box
      role="group"
      aria-label={`${project.name} goals`}
      style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}
    >
      {goals.map(goalRow)}
      {done.length > 0 ? (
        <GoalRow
          title="Done"
          status={done.length === 1 ? '1 goal' : `${String(done.length)} goals`}
          expanded={doneShown}
          flush
          onToggle={() => {
            setDoneShown(!doneShown);
          }}
        >
          <Box role="group" aria-label="Done goals">
            {done.map(goalRow)}
          </Box>
        </GoalRow>
      ) : null}
    </Box>
  );
}
