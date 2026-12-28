import {
  ACTIVITY_GROUP_WINDOW_MS,
  AGENT_GROUP_WINDOW_MS,
  NOTICE_BODY_MAX,
  NoticeDecider,
  type ActivityRow,
  type NoticePostedData,
} from '@10db/contracts';

export interface PostedNotice {
  readonly seq: number;
  readonly at: string;
  readonly data: NoticePostedData;
}

interface OpenRow {
  row: ActivityRow;
  /** The newest notice's time in ms: the window is measured from it. */
  newestMs: number;
}

const byAgent = (notice: NoticePostedData): boolean => notice.decision?.by === NoticeDecider.Agent;

/** A row's lines with an earlier notice's under them, but for those it has already. */
function linesOfBoth(row: string, earlier: string): string {
  const lines = row === '' ? [] : row.split('\n');
  const more = earlier.split('\n').filter((line) => line !== '' && !lines.includes(line));
  return [...lines, ...more].join('\n').slice(0, NOTICE_BODY_MAX);
}

/**
 * Folds notices, newest first, into Activity rows: a notice joins the open row with the same key,
 * project and task when it is within the window of that row's newest notice. An agent's changes join
 * within a shorter one, across the project's tasks, and their row keeps the lines of each, since each
 * touched something else; one that spans tasks opens none. The walk stops before a notice that would start
 * a row past `pageSize`.
 */
export function groupNotices(
  notices: readonly PostedNotice[],
  pageSize: number,
): { readonly rows: ActivityRow[]; readonly consumed: number; readonly full: boolean } {
  const open: OpenRow[] = [];
  let consumed = 0;
  for (const notice of notices) {
    const ms = Date.parse(notice.at);
    const target = open.find(
      (o) =>
        o.row.key === notice.data.key &&
        o.row.projectId === notice.data.projectId &&
        (byAgent(notice.data) || o.row.taskId === notice.data.taskId) &&
        o.newestMs - ms <=
          (byAgent(notice.data) ? AGENT_GROUP_WINDOW_MS : ACTIVITY_GROUP_WINDOW_MS),
    );
    if (target) {
      const { row } = target;
      const body = byAgent(notice.data) ? linesOfBoth(row.body, notice.data.body) : row.body;
      const taskId = row.taskId === notice.data.taskId ? row.taskId : null;
      target.row = { ...row, taskId, body, count: row.count + 1, firstAt: notice.at };
    } else {
      if (open.length === pageSize) return { rows: open.map((o) => o.row), consumed, full: true };
      open.push({
        row: {
          ...notice.data,
          seq: notice.seq,
          at: notice.at,
          firstAt: notice.at,
          count: 1,
          asking: false,
          undone: false,
        },
        newestMs: ms,
      });
    }
    consumed += 1;
  }
  return { rows: open.map((o) => o.row), consumed, full: false };
}
