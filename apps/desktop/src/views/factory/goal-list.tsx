import {
  GoalStatus,
  type GoalListDto,
  type GoalSummaryDto,
  type ProjectViewDto,
} from '@10db/contracts';
import type { MantineColor } from '@mantine/core';
import { useNow } from '../../shell/relative';
import { StatusDot } from '../../shell/status-dot';
import classes from './factory-overview.module.css';
import { Fold } from './fold';
import { GoalRow } from './goal-row';
import { GOAL_STATUS_LOOK } from '../board/goal-status';
import { goalDetails, goalStatusWord, groupGoals, verdictLine } from './goal-status';
import { shortAgo } from './short-ago';
import { goalBar } from './factory-summary';
import { StackedBar } from './stacked-bar';

/** The statuses whose words take their color, since they ask for the builder; the rest are dimmed. */
const STATUS_WORD_COLOR: Partial<Readonly<Record<GoalStatus, MantineColor>>> = {
  [GoalStatus.Failed]: 'red',
  [GoalStatus.WaitingOnYou]: 'yellow',
};

/** "3 new since 3h ago", when the goal has items in its window: the row's hover card says it whole. */
function newsOf(summary: GoalSummaryDto, now: number): string | undefined {
  if (summary.newItems === 0) return undefined;
  const since = summary.digest.since;
  return since === null
    ? `${String(summary.newItems)} new`
    : `${String(summary.newItems)} new since ${shortAgo(since, now)}`;
}

/**
 * The project's goals as one list: open goals in status order, then the done ones behind one
 * fold. Each goal's row opens its page. Work in no goal is listed under the goals, in its project's row.
 */
export function GoalList({
  project,
  list,
}: {
  readonly project: ProjectViewDto;
  readonly list: GoalListDto;
}) {
  const now = useNow();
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
        statusColor={STATUS_WORD_COLOR[summary.digest.status] ?? 'dimmed'}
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
        bar={<StackedBar counts={goalBar(summary.digest.progress)} size="sm" />}
      />
    );
  }

  return (
    <div role="group" aria-label={`${project.name} goals`} className={classes['tray']}>
      {goals.map(goalRow)}
      {done.length > 0 ? (
        <Fold
          mark={<StatusDot color="green" />}
          label={done.length === 1 ? '1 goal done' : `${String(done.length)} goals done`}
        >
          <div role="group" aria-label="Done goals" className={classes['foldRows']}>
            {done.map(goalRow)}
          </div>
        </Fold>
      ) : null}
    </div>
  );
}
