import {
  BoardStatus,
  listReachSearch,
  TaskDto,
  TaskStatus,
  type TaskRowDto,
} from '@10db/contracts';
import type { CommandDeps } from './commands';
import { TendbError } from './errors';
import { clean } from './local-paths';
import { readOwnTask } from './task-progress';
import { readList, rowsOf } from './tasks-command';

/** The shape `task --board` prints; it goes up when a field is renamed or removed. */
const BOARD_FORMAT = 1;

/** All that the task's own read is used for: which project's list holds its row. */
const Identity = TaskDto.pick({ id: true, projectId: true });

/** A URL, one naming a local path included once that path is left out. */
const URL_TEXT = /[a-z][a-z0-9+.-]*:\/\/(?:<local path>|[^\s'"`<>])*/gi;

/** Text of a task as this view prints it: no path of this machine and no URL. */
const scrub = (text: string): string => clean(text).replace(URL_TEXT, '<url>');

/**
 * What the row says the task carries and what holds it. A settled row names none of that, so it is null,
 * unknown; on a live row a missing count is zero and anything else missing was not supplied.
 */
function carriedOf(row: TaskRowDto) {
  if (row.settled === true) {
    return {
      status: TaskStatus.Done,
      boardStatus: BoardStatus.Done,
      settled: true,
      parked: null,
      attachmentCount: null,
      prerequisiteDepth: null,
      linearUnlinked: null,
      lastRecordedLinearHold: null,
      blocked: null,
    };
  }
  const { autoStartHold: hold, blocked } = row;
  return {
    status: row.status,
    boardStatus: row.boardStatus,
    settled: false,
    // A column holds the card whatever its status reads; which column is not printed.
    parked: row.boardColumnId !== null,
    attachmentCount: row.attachmentCount ?? 0,
    prerequisiteDepth: row.prerequisiteDepth ?? null,
    linearUnlinked: row.linearUnlinked ?? false,
    lastRecordedLinearHold:
      hold === undefined
        ? null
        : { planFirst: hold.planFirst, blockedBy: hold.blockedBy.map(scrub) },
    blocked:
      blocked === undefined
        ? null
        : { why: scrub(blocked.why), next: scrub(blocked.next), until: blocked.until ?? null },
  };
}

/**
 * Prints what one task carries and what holds its automatic start, as JSON: its own read for the project, then
 * that project's task list reaching this one task, so a task past the recent history is found. No other row
 * is printed. Reads only.
 */
export async function printTaskBoard(id: string, deps: CommandDeps): Promise<void> {
  const task = await readOwnTask(id, deps, Identity);
  const reach = listReachSearch({ taskIds: [task.id] });
  const rows = await readList(
    deps,
    `/projects/${task.projectId}/tasks${reach}`,
    rowsOf(task.projectId),
  );
  const row = rows.find((each) => each.id === task.id);
  if (!row) {
    throw new TendbError(
      `10db's task list does not hold ${task.id}; a removed (cancelled) task is never listed.`,
    );
  }
  deps.out(
    JSON.stringify(
      { format: BOARD_FORMAT, taskId: task.id, projectId: task.projectId, ...carriedOf(row) },
      null,
      2,
    ),
  );
}
