import {
  DELEGATED_ANSWER_KEY,
  EventType,
  NoticeDecider,
  NoticePostedData,
  decidingRule,
  type ActivityPageDto,
  type ActivityPageQuery,
  type DecisionRule,
  type ActivityRow,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import { and, asc, desc, eq, inArray, lt, sql, type SQL } from 'drizzle-orm';
import * as schema from '../schema';
import { groupNotices, type PostedNotice } from './activity-group';
import { ofActiveProject } from './projects';
import { askingRules, undoneRows } from './rule-asking';
import type { DbReader } from './store';

const events = schema.events;

/**
 * `type = 'notice.posted'` as a literal, the WHERE of the partial `events_notice_idx`. With the literal
 * SQLite matches the index when it prepares the statement; a bound value matches only through a
 * re-prepare once the value is bound. The value is a contracts constant, never input.
 */
export const isPostedNotice: SQL = sql`${events.type} = ${sql.raw(`'${EventType.NoticePosted}'`)}`;

/**
 * `type = 'notice.posted'` in a form SQLite can't match to `events_notice_idx`'s WHERE, for a read that
 * seeks `events_entity_idx` by entity: the cast still lets the type be that index's third column. A
 * bound value alone is matched once bound, and with no table statistics a read of several ids would
 * then walk every notice in the log instead of seeking each id.
 */
const isPostedNoticeByEntity: SQL = sql`${events.type} = cast(${EventType.NoticePosted} as text)`;

/** `%`, `_` and `\` in a search are literal, under `ESCAPE '\'`. */
function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

function filterOf(q: ActivityPageQuery): SQL[] {
  const where: SQL[] = [];
  // A task's or project's page seeks its own entities; walking every notice newest first would be
  // slowest for the quietest project. Only the all-projects page walks `events_notice_idx`.
  if (q.task !== undefined) {
    where.push(isPostedNoticeByEntity, eq(events.entityType, 'task'), eq(events.entityId, q.task));
  } else if (q.project !== undefined) {
    where.push(
      isPostedNoticeByEntity,
      sql`((${events.entityType} = 'project' AND ${events.entityId} = ${q.project})
        OR (${events.entityType} = 'task' AND ${events.entityId} IN
          (SELECT ${schema.tasks.id} FROM ${schema.tasks} WHERE ${schema.tasks.projectId} = ${q.project})))`,
    );
  } else {
    // The all-projects list leaves out an archived project's notices and its tasks'.
    where.push(
      isPostedNotice,
      sql`NOT ((${events.entityType} = 'project' AND ${events.entityId} IN
          (SELECT ${schema.projects.id} FROM ${schema.projects} WHERE ${schema.projects.archivedAt} IS NOT NULL))
        OR (${events.entityType} = 'task' AND ${events.entityId} IN
          (SELECT ${schema.tasks.id} FROM ${schema.tasks} WHERE NOT ${ofActiveProject(schema.tasks.projectId)})))`,
    );
  }
  // Only what 10db decided for the builder names a rule.
  if (q.decided !== undefined)
    where.push(sql`json_extract(${events.data}, '$.decision.rule') IS NOT NULL`);
  if (q.agents !== undefined)
    where.push(
      sql`(json_extract(${events.data}, '$.decision.by') = ${NoticeDecider.Agent}
        OR json_extract(${events.data}, '$.key') LIKE ${`${DELEGATED_ANSWER_KEY}%`})`,
    );
  if (q.q !== undefined) {
    const pattern = likePattern(q.q);
    where.push(
      sql`(json_extract(${events.data}, '$.line') LIKE ${pattern} ESCAPE '\\'
        OR json_extract(${events.data}, '$.body') LIKE ${pattern} ESCAPE '\\')`,
    );
  }
  return where;
}

/**
 * One page of Activity: notice.posted events, newest seq first, folded into rows by `groupNotices`.
 * It reads chunks until the page is full or the log runs out. A notice whose data doesn't parse is
 * skipped. A burst that interleaves with another key across a page boundary can split into two rows;
 * that is accepted.
 */
export function pageActivity(db: DbReader, q: ActivityPageQuery): ActivityPageDto {
  const page = pageNotices(db, q);
  const taskTitles = titlesOf(db, page.rows);
  const undone = undoneRows(db);
  const asking = new Map<ProjectId, ReadonlySet<DecisionRule>>();
  return {
    ...page,
    taskTitles,
    rows: page.rows.map((row) => {
      if (row.decision === undefined) return row;
      const { projectId } = row;
      const rule = decidingRule(row.decision);
      let rules = projectId === null ? undefined : asking.get(projectId);
      if (projectId !== null && rules === undefined) {
        rules = askingRules(db, projectId);
        asking.set(projectId, rules);
      }
      return {
        ...row,
        asking: rule !== null && rules?.has(rule) === true,
        undone: undone.has(row.seq),
      };
    }),
  };
}

/** The title each row's task has now, read in one query for the page. */
function titlesOf(db: DbReader, rows: readonly ActivityRow[]): Record<TaskId, string> {
  const ids = [...new Set(rows.flatMap((row) => (row.taskId === null ? [] : [row.taskId])))];
  if (ids.length === 0) return {};
  return Object.fromEntries(
    db
      .select({ id: schema.tasks.id, title: schema.tasks.title })
      .from(schema.tasks)
      .where(inArray(schema.tasks.id, ids))
      .all()
      .map((task) => [task.id, task.title]),
  );
}

/** The notice.posted event with this seq, or null when it is not one. */
export function getPostedNotice(db: DbReader, seq: number): PostedNotice | null {
  const row = db
    .select({ seq: events.seq, at: events.at, data: events.data })
    .from(events)
    .where(and(eq(events.seq, seq), eq(events.type, EventType.NoticePosted)))
    .get();
  if (row === undefined) return null;
  const data = NoticePostedData.safeParse(row.data);
  return data.success ? { seq: row.seq, at: row.at, data: data.data } : null;
}

function pageNotices(db: DbReader, q: ActivityPageQuery): Omit<ActivityPageDto, 'taskTitles'> {
  const chunkSize = Math.max(100, 4 * q.pageSize);
  const where = filterOf(q);
  let below = q.after;
  const notices: PostedNotice[] = [];
  for (;;) {
    const chunk = db
      .select({ seq: events.seq, at: events.at, data: events.data })
      .from(events)
      .where(and(...where, below === undefined ? undefined : lt(events.seq, below)))
      .orderBy(desc(events.seq))
      .limit(chunkSize)
      .all();
    for (const row of chunk) {
      const data = NoticePostedData.safeParse(row.data);
      if (data.success) notices.push({ seq: row.seq, at: row.at, data: data.data });
    }
    const grouped = groupNotices(notices, q.pageSize);
    const last = chunk.at(-1);
    if (grouped.full) {
      const lastConsumed = notices[grouped.consumed - 1];
      return { rows: grouped.rows, next: lastConsumed?.seq ?? null };
    }
    if (chunk.length < chunkSize || last === undefined) return { rows: grouped.rows, next: null };
    below = last.seq;
  }
}

/** The notices with this key posted under any of the tasks, oldest first: when each was posted and its line. */
export function noticesByKey(
  db: DbReader,
  taskIds: readonly TaskId[],
  key: string,
): { readonly at: string; readonly line: string }[] {
  if (taskIds.length === 0) return [];
  return db
    .select({ at: events.at, data: events.data })
    .from(events)
    .where(
      and(
        eq(events.entityType, 'task'),
        inArray(events.entityId, [...taskIds]),
        isPostedNoticeByEntity,
        sql`json_extract(${events.data}, '$.key') = ${key}`,
      ),
    )
    .orderBy(asc(events.seq))
    .all()
    .flatMap((row) => {
      const data = NoticePostedData.safeParse(row.data);
      return data.success ? [{ at: row.at, line: data.data.line }] : [];
    });
}

/** Whether a project has a notice with this key posted under it: the marker a one-time notice leaves. */
export function hasNoticeKey(db: DbReader, projectId: ProjectId, key: string): boolean {
  return (
    db
      .select({ seq: events.seq })
      .from(events)
      .where(
        and(
          eq(events.entityType, 'project'),
          eq(events.entityId, projectId),
          isPostedNoticeByEntity,
          sql`json_extract(${events.data}, '$.key') = ${key}`,
        ),
      )
      .limit(1)
      .get() !== undefined
  );
}

/** Whether the app has a notice with this key posted under it: the marker a once-per-install notice leaves. */
export function hasAppNoticeKey(db: DbReader, key: string): boolean {
  return (
    db
      .select({ seq: events.seq })
      .from(events)
      .where(
        and(
          eq(events.entityType, 'app'),
          isPostedNoticeByEntity,
          sql`json_extract(${events.data}, '$.key') = ${key}`,
        ),
      )
      .limit(1)
      .get() !== undefined
  );
}

/** The body of the newest notice with this key posted under the project, or null when there is none. */
export function latestProjectNoticeBody(
  db: DbReader,
  projectId: ProjectId,
  key: string,
): string | null {
  const row = db
    .select({ data: events.data })
    .from(events)
    .where(
      and(
        eq(events.entityType, 'project'),
        eq(events.entityId, projectId),
        isPostedNoticeByEntity,
        sql`json_extract(${events.data}, '$.key') = ${key}`,
      ),
    )
    .orderBy(desc(events.seq))
    .limit(1)
    .get();
  const data = NoticePostedData.safeParse(row?.data);
  return data.success ? data.data.body : null;
}
