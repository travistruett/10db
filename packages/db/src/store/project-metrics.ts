import {
  CARD_ANSWERED_FROM,
  CARD_WAITS_UNTIL,
  DISMISS_CHOICES,
  EventType,
  InboxKind,
  InboxState,
  isBuildersAnswer,
  median,
  METRICS_LIST_LIMIT,
  TaskStatus,
  type MetricsCardType,
  type MetricsDto,
  type MetricsFigures,
  type MetricsPeriod,
  type MetricsTask,
  type ProjectId,
  type RecordedAnswer,
  type TaskId,
} from '@10db/contracts';
import {
  and,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lte,
  max,
  ne,
  sql,
  type SQL,
} from 'drizzle-orm';
import * as schema from '../schema';
import { RESOLVED_BY_TEN_DB } from './inbox-page';
import type { DbReader } from './store';

// Factory's Metrics: a period's figures beside the period before it, computed from the tasks, their runs'
// sessions and events, and the Inbox. Nothing is stored: they are recomputed on each read, in five queries
// however many tasks are done, each counting in SQL and narrowed by a subquery on the done tasks.

const DAY_MS = 86_400_000;
const items = schema.inboxItems;

/** What `step.changed` records as `sentBackBy` when the builder, not a check, sent the work back. */
const BUILDER_SENT_BACK = 'builder';

/** The text before the first colon of `column`, or all of it when it has none. */
const beforeColon = (column: typeof items.foldKey | typeof items.title): SQL =>
  sql`substr(${column}, 1, instr(${column} || ':', ':') - 1)`;

/**
 * Whether the fold key names a type. The ask path gives a card with no key of its own the sha256 of what
 * was asked, 64 lowercase hex characters: it tells two asks apart and says nothing of their type. Nor
 * does a key with nothing before its first colon.
 */
const FOLD_KEY_TYPED = sql`(${items.foldKey} IS NOT NULL AND ${items.foldKey} <> ''
  AND ${items.foldKey} NOT LIKE ':%'
  AND NOT (length(${items.foldKey}) = 64 AND ${items.foldKey} NOT GLOB '*[^0-9a-f]*'))`;

/** A flag's title up to its first colon; empty when the title starts with one. */
const TITLE_PREFIX = sql`trim(${beforeColon(items.title)})`;

/**
 * A card's type: its fold-key prefix. A card whose key names no type is a flag typed by its title up to
 * the first colon, or any other kind typed by the kind, whose title is the question asked. A flag with
 * no title prefix is typed by its kind, so a type is never empty.
 */
const TYPE = sql<string>`CASE
  WHEN ${FOLD_KEY_TYPED} THEN ${beforeColon(items.foldKey)}
  WHEN ${items.kind} = ${InboxKind.Flag} AND ${TITLE_PREFIX} <> '' THEN ${TITLE_PREFIX}
  ELSE ${items.kind}
END`;

/** Whether the card's detail holds nothing under `key`. */
const detailLacks = (key: string): SQL => sql`json_type(${items.detail}, ${`$."${key}"`}) IS NULL`;

interface Card {
  readonly type: string;
  readonly title: string;
  readonly state: InboxState;
  readonly answer: RecordedAnswer | null;
  readonly byTenDb: number;
  readonly createdAt: string;
}

/** How a card ended. 10db's own close comes first: an answer it carries then is not one a person gave. */
const CardEnd = { Answered: 'answered', Unanswered: 'unanswered', Other: 'other' } as const;
type CardEnd = (typeof CardEnd)[keyof typeof CardEnd];

/** An open card, and one a stakeholder, a rule or an agent of its own accord answered, is `other`. */
function endOf(card: Card): CardEnd {
  if (
    card.state === InboxState.Cancelled ||
    card.state === InboxState.Expired ||
    card.byTenDb === 1
  )
    return CardEnd.Unanswered;
  if (card.answer === null) return CardEnd.Other;
  if (DISMISS_CHOICES.includes(card.answer.choice)) return CardEnd.Unanswered;
  return isBuildersAnswer(card.answer) ? CardEnd.Answered : CardEnd.Other;
}

/** The project's cards raised after `from`, newest first, that were put to someone. */
function cardsSince(db: DbReader, projectId: ProjectId, from: string, to: string): Card[] {
  return db
    .select({
      type: TYPE,
      title: items.title,
      state: items.state,
      answer: items.answer,
      byTenDb: sql<number>`coalesce(${RESOLVED_BY_TEN_DB}, 0)`,
      createdAt: items.createdAt,
    })
    .from(items)
    .where(
      and(
        eq(items.projectId, projectId),
        gt(items.createdAt, from),
        lte(items.createdAt, to),
        // A reviewer's feedback is read in the builder's own time and holds nothing up.
        ne(items.kind, InboxKind.Feedback),
        // A card answered from a record was never open, and one still held back is not the builder's yet.
        detailLacks(CARD_ANSWERED_FROM),
        detailLacks(CARD_WAITS_UNTIL),
      ),
    )
    .orderBy(desc(items.createdAt))
    .all();
}

function cardTypes(cards: readonly Card[]): MetricsCardType[] {
  const byType = new Map<string, MetricsCardType>();
  for (const card of cards) {
    // The cards come newest first, so the first of a type is its example.
    const known = byType.get(card.type) ?? {
      type: card.type,
      example: card.title,
      raised: 0,
      answered: 0,
      closedUnanswered: 0,
    };
    const end = endOf(card);
    byType.set(card.type, {
      ...known,
      raised: known.raised + 1,
      answered: known.answered + (end === CardEnd.Answered ? 1 : 0),
      closedUnanswered: known.closedUnanswered + (end === CardEnd.Unanswered ? 1 : 0),
    });
  }
  return [...byType.values()].sort((a, b) => b.raised - a.raised || a.type.localeCompare(b.type));
}

/**
 * The project's done tasks that could have become done after `from`, with what each took. A task still in a
 * Workbench pass is left out, and so are the runs of a pass for a task taken out of one: those are the
 * builder's own turns, not the factory's work.
 */
function doneTasks(db: DbReader, projectId: ProjectId, from: string): MetricsTask[] {
  const candidates = and(
    eq(schema.tasks.projectId, projectId),
    eq(schema.tasks.status, TaskStatus.Done),
    isNull(schema.tasks.passId),
    // Becoming done updates the task, so an earlier update means it was done earlier.
    gt(schema.tasks.updatedAt, from),
  );
  const ids = db.select({ id: schema.tasks.id }).from(schema.tasks).where(candidates);
  const tasks = db
    .select({ id: schema.tasks.id, title: schema.tasks.title, updatedAt: schema.tasks.updatedAt })
    .from(schema.tasks)
    .where(candidates)
    .all();
  // The last change to done: a task reopened by a merge run and done again counts when it finished.
  const doneAt = new Map<string, string | null>(
    db
      .select({ taskId: schema.events.entityId, at: max(schema.events.at) })
      .from(schema.events)
      .where(
        and(
          eq(schema.events.entityType, 'task'),
          eq(schema.events.type, EventType.TaskChanged),
          sql`json_extract(${schema.events.data}, '$.status') = ${TaskStatus.Done}`,
          inArray(schema.events.entityId, ids),
        ),
      )
      .groupBy(schema.events.entityId)
      .all()
      .map((e) => [e.taskId, e.at]),
  );
  const ownRun = and(inArray(schema.workstreams.taskId, ids), isNull(schema.batches.passId));
  const sessions = new Map(
    db
      .select({ taskId: schema.workstreams.taskId, n: count() })
      .from(schema.sessions)
      .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.sessions.workstreamId))
      .leftJoin(schema.batches, eq(schema.batches.id, schema.workstreams.batchId))
      .where(ownRun)
      .groupBy(schema.workstreams.taskId)
      .all()
      .map((s) => [s.taskId, s.n]),
  );
  const by = sql<string>`json_extract(${schema.events.data}, '$.sentBackBy')`;
  const sentBack = new Map<TaskId, MetricsTask['sentBack']>();
  for (const s of db
    .select({ taskId: schema.workstreams.taskId, by, times: count() })
    .from(schema.events)
    .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.events.entityId))
    .leftJoin(schema.batches, eq(schema.batches.id, schema.workstreams.batchId))
    .where(
      and(
        eq(schema.events.entityType, 'workstream'),
        eq(schema.events.type, EventType.StepChanged),
        // Named by id, so the event log is read by its entity index and never walked.
        inArray(
          schema.events.entityId,
          db
            .select({ id: schema.workstreams.id })
            .from(schema.workstreams)
            .where(inArray(schema.workstreams.taskId, ids)),
        ),
        sql`json_type(${schema.events.data}, '$.sentBackBy') = 'text'`,
        ne(by, BUILDER_SENT_BACK),
        isNull(schema.batches.passId),
      ),
    )
    .groupBy(schema.workstreams.taskId, by)
    .orderBy(desc(count()))
    .all())
    sentBack.set(s.taskId, [...(sentBack.get(s.taskId) ?? []), { by: s.by, times: s.times }]);
  return tasks.map((task) => ({
    taskId: task.id,
    title: task.title,
    // A task whose change was never logged has only its last update.
    doneAt: doneAt.get(task.id) ?? task.updatedAt,
    sessions: sessions.get(task.id) ?? 0,
    sentBack: sentBack.get(task.id) ?? [],
  }));
}

function figures(tasks: readonly MetricsTask[], cards: readonly Card[]): MetricsFigures {
  return {
    finished: tasks.length,
    sentBack: tasks.filter((t) => t.sentBack.length > 0).length,
    sessionsPerTask: median(tasks.map((t) => t.sessions).filter((n) => n > 0)),
    cardsRaised: cards.length,
    cardsAnswered: cards.filter((c) => endOf(c) === CardEnd.Answered).length,
  };
}

const timesSentBack = (task: MetricsTask): number => task.sentBack.reduce((n, s) => n + s.times, 0);

/** The first tasks by `rank`, the most first and then the newest. */
const top = (tasks: readonly MetricsTask[], rank: (t: MetricsTask) => number): MetricsTask[] =>
  [...tasks]
    .filter((t) => rank(t) > 0)
    .sort((a, b) => rank(b) - rank(a) || b.doneAt.localeCompare(a.doneAt))
    .slice(0, METRICS_LIST_LIMIT);

/** The project's figures for the last `days` days and for as many days before them, and what is behind them. */
export function projectMetrics(
  db: DbReader,
  projectId: ProjectId,
  now: Date,
  days: MetricsPeriod,
): Omit<MetricsDto, 'acceptance'> {
  const daysAgo = (n: number): string => new Date(now.getTime() - n * DAY_MS).toISOString();
  const [to, from, beforeFrom] = [now.toISOString(), daysAgo(days), daysAgo(2 * days)];
  const done = doneTasks(db, projectId, beforeFrom).filter(
    (t) => t.doneAt > beforeFrom && t.doneAt <= to,
  );
  const cards = cardsSince(db, projectId, beforeFrom, to);
  const tasks = done.filter((t) => t.doneAt > from);
  const raised = cards.filter((c) => c.createdAt > from);
  return {
    days,
    now: figures(tasks, raised),
    before: figures(
      done.filter((t) => t.doneAt <= from),
      cards.filter((c) => c.createdAt <= from),
    ),
    tasks: {
      finished: [...tasks]
        .sort((a, b) => b.doneAt.localeCompare(a.doneAt))
        .slice(0, METRICS_LIST_LIMIT),
      sentBack: top(tasks, timesSentBack),
      sessions: top(tasks, (t) => t.sessions),
    },
    cardTypes: cardTypes(raised),
  };
}
