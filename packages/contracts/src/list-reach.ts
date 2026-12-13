import { z } from 'zod';
import { BatchId, GoalId, TaskId } from './ids';

/**
 * How many finished tasks the project's task list sends beyond the open ones: the newest by update time.
 * The Board's Done column shows fewer before "Show All".
 */
export const LIST_SETTLED_WINDOW = 50;

/** The most task IDs one list read can ask for by name. */
export const LIST_REACH_MAX_TASKS = 200;

/** What a list read reaches beyond its default window of open work and recent history. */
export interface ListReach {
  /** Every task of this goal, and the batches they ran in. */
  readonly goalId?: GoalId;
  /** These tasks, and the batches they ran in. */
  readonly taskIds?: readonly TaskId[];
  /** All of the project's history. */
  readonly history?: boolean;
}

const TaskIdList = z.array(TaskId).max(LIST_REACH_MAX_TASKS);

function splitIds(value: string): string[] {
  return value === '' ? [] : value.split(',');
}

/**
 * The query string of `GET /projects/:projectId/tasks` and `GET /projects/:projectId/batches`. With none
 * of it a list is the open work and the recent history; each field reaches further, and the lists answer
 * the same reach so a task and its batch arrive together.
 */
export const ListReachQuery = z.strictObject({
  goalId: GoalId.optional(),
  /** Comma-separated task IDs. */
  taskIds: z
    .string()
    .refine((value) => TaskIdList.safeParse(splitIds(value)).success, {
      error: `Name at most ${String(LIST_REACH_MAX_TASKS)} task IDs, separated by commas`,
    })
    .optional(),
  history: z.literal('all').optional(),
});
export type ListReachQuery = z.output<typeof ListReachQuery>;

/**
 * The query string of `GET /workstreams`. `active` picks the runs that are not finished (the default) or the
 * run list; the run list is the window of runs of the tasks the project lists (`ListReachQuery` says how
 * far each field reaches). `batchId` picks one batch's runs instead, however old: no window applies to them.
 */
export const WorkstreamListQuery = ListReachQuery.extend({
  active: z.string().optional(),
  batchId: BatchId.optional(),
});
export type WorkstreamListQuery = z.output<typeof WorkstreamListQuery>;

/** The reach a validated query string asks for. */
export function readListReach(query: ListReachQuery): ListReach {
  return {
    ...(query.goalId === undefined ? {} : { goalId: query.goalId }),
    ...(query.taskIds === undefined ? {} : { taskIds: TaskIdList.parse(splitIds(query.taskIds)) }),
    ...(query.history === undefined ? {} : { history: true }),
  };
}

/** A reach as a URL search string, with its `?`; empty for the empty reach. */
export function listReachSearch(reach: ListReach | undefined): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(listReachQuery(reach))) {
    if (value !== undefined) search.set(key, value);
  }
  const text = search.toString();
  return text === '' ? '' : `?${text}`;
}

/** The query string a reach is asked for with; the empty reach has none. */
export function listReachQuery(reach: ListReach | undefined): ListReachQuery {
  if (reach === undefined) return {};
  return {
    ...(reach.goalId === undefined ? {} : { goalId: reach.goalId }),
    ...(reach.taskIds === undefined || reach.taskIds.length === 0
      ? {}
      : { taskIds: reach.taskIds.join(',') }),
    ...(reach.history === true ? { history: 'all' as const } : {}),
  };
}
