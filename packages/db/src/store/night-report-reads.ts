import {
  AcceptanceDetail,
  type AcceptanceCriterionResult,
  ASSUMED_OPTION_DETAIL,
  CARD_TYPE,
  CARD_WAITS_UNTIL,
  EventType,
  EvidenceKind,
  InboxState,
  WorkstreamState,
  type AccountId,
  type AssumptionOutcome,
  type BatchId,
  type InboxItemId,
  type ProjectId,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import { and, eq, gte, inArray, isNotNull, sql, type SQL } from 'drizzle-orm';
import * as schema from '../schema';
import { chunks } from './id-chunks';
import { projectFollowUpSources } from './follow-up-chain';
import type { DbReader } from './store';

// What the night report reads, as plain rows. The report's rules (roots, landings, lanes) are the daemon's
// `night-report` module; this file only gathers. Runs are read from `lookbackDays` before the window, so a run
// that started earlier and was still working in it keeps its history.

const DAY_MS = 86_400_000;
const LOOKBACK_DAYS = 30;

export interface NightReportProject {
  readonly id: ProjectId;
  readonly name: string;
  readonly delivery: string;
  readonly maxLanes: number;
}

export interface NightReportTask {
  readonly id: TaskId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly createdAt: string;
}

export interface NightReportRunRows {
  readonly id: WorkstreamId;
  readonly taskId: TaskId;
  readonly projectId: ProjectId;
  readonly batchId: BatchId | null;
  readonly state: WorkstreamState;
  readonly createdAt: string;
  /** Its review rounds ran out and it shipped with its findings filed. */
  readonly shippedAtLimit: boolean;
  readonly transitions: readonly {
    at: string;
    to: string;
    reason: string | null;
  }[];
  /** The wait a queued run showed from `at` on; null kind when the wait cleared. */
  readonly waits: readonly { at: string; kind: string | null }[];
  readonly sessions: readonly {
    provider: string;
    limitShare: number;
    tokens: number;
  }[];
  readonly handoffCauses: readonly (string | null)[];
  readonly gates: readonly { at: string; durationMs: number; exitCode: number | null }[];
  readonly commitTimes: readonly string[];
  /** Its acceptance rows, oldest first: what was read of each criterion, and whether it was the landing's read. */
  readonly acceptance: readonly {
    atLanding: boolean;
    criteria: readonly AcceptanceCriterionResult[];
  }[];
}

export interface NightReportBatch {
  readonly id: BatchId;
  readonly projectId: ProjectId;
  readonly state: string;
  readonly prState: string | null;
  readonly prChecks: string | null;
  /** The state of the base's required checks on the pull request's head, as last read. */
  readonly prRequiredState: string | null;
  readonly gateExitCode: number | null;
  /** Set when the batch was delivered by a pull request, whatever the project's mode is now. */
  readonly prUrl: string | null;
  /** GitHub merged it by itself once its required checks passed. */
  readonly autoMerge: boolean;
  /** When GitHub merged it, from its runs' landing rows; null when no row says. */
  readonly prMergedAt: string | null;
  /** The ship check's runs, oldest first: a rerun of failing test files has another command. */
  readonly gates: readonly { command: string; exitCode: number | null }[];
  readonly ciFixOf: BatchId | null;
  /** When it reached Shipped, from its events; null when it never did. */
  readonly shippedAt: string | null;
}

export interface NightReportInputs {
  readonly projects: readonly NightReportProject[];
  readonly tasks: readonly NightReportTask[];
  /** `taskId` was filed to follow `sourceTaskId`, as the follow-up chain records it. */
  readonly followUpSources: readonly { taskId: TaskId; sourceTaskId: TaskId }[];
  readonly runs: readonly NightReportRunRows[];
  readonly batches: readonly NightReportBatch[];
  /** `ask` is true for a card the builder decides: one they must answer, apart from statuses and rule cards. */
  readonly cards: readonly {
    projectId: ProjectId;
    kind: string;
    foldKey: string | null;
    title: string;
    /** The card's `detail.cardType` marker, null for a card raised before markers. */
    cardType: string | null;
    ask: boolean;
  }[];
  /** What the lanes assumed in the window when they asked a question. */
  readonly assumptions: readonly {
    projectId: ProjectId;
    taskId: TaskId;
    question: string;
    assumed: string | null;
    answer: string | null;
    /** The task an answer filed; null when it filed none. */
    changeTaskId: TaskId | null;
    outcome: AssumptionOutcome;
  }[];
  /** The asks open now: what the builder still has to decide, and what only their hands can fix. */
  readonly openAsks: readonly {
    id: InboxItemId;
    projectId: ProjectId;
    title: string;
    /** The one of the seven things only the builder owns, as the card stored it; null when it named none. */
    owns: string | null;
  }[];
  /** Sessions started in the window, summed by the account that paid for them. */
  readonly accountUse: readonly {
    accountId: AccountId;
    label: string;
    kind: string;
    sessions: number;
    /** The plan meter's share the sessions took, in percent of the plan's limit. */
    limitShare: number;
    tokens: number;
    costUsd: number;
  }[];
}

/** A row stored before the tier and decider were kept is the builder's ask, as the Inbox reads it. */
const isAsk = (tier: string | null, decider: string | null): boolean =>
  (tier ?? 'ask') === 'ask' && (decider ?? 'builder') === 'builder';

/** Whether a card asks the builder for something now: not one still waiting, or one its run went ahead on. */
const stillAsks = (row: {
  readonly tier: string | null;
  readonly decider: string | null;
  readonly waits: string | null;
  readonly assumed: string | null;
}): boolean => row.waits === null && row.assumed === null && isAsk(row.tier, row.decider);

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const num = (value: unknown): number | null => (typeof value === 'number' ? value : null);

/**
 * The cards that are the builder's to decide. A failure still waiting for 10db is not yet one, and a question its run
 * went ahead on is no longer one, so the count is the Inbox's.
 */
function asksWhere(db: DbReader, where: SQL) {
  return db
    .select({
      id: schema.inboxItems.id,
      projectId: schema.inboxItems.projectId,
      title: schema.inboxItems.title,
      tier: schema.inboxItems.tier,
      decider: sql<
        string | null
      >`coalesce(${schema.inboxItems.decider}, json_extract(${schema.inboxItems.detail}, '$.decider'))`,
      owns: sql<string | null>`json_extract(${schema.inboxItems.detail}, '$.owns')`,
      waits: sql<
        string | null
      >`json_extract(${schema.inboxItems.detail}, '$.${sql.raw(CARD_WAITS_UNTIL)}')`,
      assumed: sql<
        string | null
      >`json_extract(${schema.inboxItems.detail}, '$.${sql.raw(ASSUMED_OPTION_DETAIL)}')`,
    })
    .from(schema.inboxItems)
    .where(where)
    .orderBy(schema.inboxItems.createdAt)
    .all()
    .filter(stillAsks);
}

/** The cards raised since then that were the builder's to decide, open or closed. */
export function countDecisions(db: DbReader, since: string): number {
  return asksWhere(db, gte(schema.inboxItems.createdAt, since)).length;
}

/** The tasks a run finished since then, not counting work 10db filed for itself. */
export function countFinishedTasks(db: DbReader, since: string): number {
  return (
    db
      .select({ tasks: sql<number>`count(distinct ${schema.workstreams.taskId})` })
      .from(schema.events)
      .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.events.entityId))
      .where(
        and(
          eq(schema.events.type, EventType.WorkstreamChanged),
          gte(schema.events.at, since),
          sql`json_extract(${schema.events.data}, '$.to') = ${WorkstreamState.Done}`,
          eq(schema.workstreams.selfStarted, false),
        ),
      )
      .get()?.tasks ?? 0
  );
}

/** What the morning sections read: the cards and assumptions of the window, the asks open now and the accounts' use. */
export type MorningInputs = Pick<
  NightReportInputs,
  'projects' | 'cards' | 'assumptions' | 'openAsks' | 'accountUse'
>;

function readMorningInputs(db: DbReader, window: { since: string; until: string }): MorningInputs {
  const projects = db
    .select({
      id: schema.projects.id,
      name: schema.projects.name,
      delivery: schema.projects.delivery,
      maxLanes: schema.projects.maxLanes,
    })
    .from(schema.projects)
    .all();
  const cardRows = db
    .select({
      projectId: schema.inboxItems.projectId,
      kind: schema.inboxItems.kind,
      foldKey: schema.inboxItems.foldKey,
      title: schema.inboxItems.title,
      cardType: sql<
        string | null
      >`json_extract(${schema.inboxItems.detail}, '$.${sql.raw(CARD_TYPE)}')`,
      tier: schema.inboxItems.tier,
      decider: sql<
        string | null
      >`coalesce(${schema.inboxItems.decider}, json_extract(${schema.inboxItems.detail}, '$.decider'))`,
      waits: sql<
        string | null
      >`json_extract(${schema.inboxItems.detail}, '$.${sql.raw(CARD_WAITS_UNTIL)}')`,
      assumed: sql<
        string | null
      >`json_extract(${schema.inboxItems.detail}, '$.${sql.raw(ASSUMED_OPTION_DETAIL)}')`,
    })
    .from(schema.inboxItems)
    .where(
      and(
        isNotNull(schema.inboxItems.createdAt),
        gte(schema.inboxItems.createdAt, window.since),
        sql`${schema.inboxItems.createdAt} < ${window.until}`,
      ),
    )
    .all();
  const cards = cardRows.map(({ tier, decider, waits, assumed, ...card }) => ({
    ...card,
    ask: stillAsks({ tier, decider, waits, assumed }),
  }));

  const assumptions = db
    .select({
      projectId: schema.assumptions.projectId,
      taskId: schema.assumptions.taskId,
      question: schema.assumptions.question,
      assumed: schema.assumptions.assumed,
      answer: schema.assumptions.answer,
      changeTaskId: schema.assumptions.changeTaskId,
      outcome: schema.assumptions.outcome,
    })
    .from(schema.assumptions)
    .where(
      and(
        gte(schema.assumptions.createdAt, window.since),
        sql`${schema.assumptions.createdAt} < ${window.until}`,
      ),
    )
    .orderBy(schema.assumptions.createdAt)
    .all();

  const openAsks = asksWhere(db, eq(schema.inboxItems.state, InboxState.Open)).map(
    ({ id, projectId, title, owns }) => ({ id, projectId, title, owns }),
  );

  const accountUse = db
    .select({
      accountId: schema.sessions.accountId,
      label: schema.accounts.label,
      kind: schema.accounts.kind,
      sessions: sql<number>`count(*)`,
      limitShare: sql<number>`coalesce(sum(${schema.sessions.limitShare}), 0)`,
      tokens: sql<number>`coalesce(sum(${schema.sessions.inputTokens} + ${schema.sessions.outputTokens}), 0)`,
      costUsd: sql<number>`coalesce(sum(${schema.sessions.costUsd}), 0)`,
    })
    .from(schema.sessions)
    .innerJoin(schema.accounts, eq(schema.sessions.accountId, schema.accounts.id))
    .where(
      and(
        gte(schema.sessions.startedAt, window.since),
        sql`${schema.sessions.startedAt} < ${window.until}`,
      ),
    )
    .groupBy(schema.sessions.accountId)
    .all();

  return { projects, cards, assumptions, openAsks, accountUse };
}

/** The acceptance rows of each run, oldest first. */
function readAcceptanceRows(
  db: DbReader,
  ids: readonly WorkstreamId[],
): Map<string, NightReportRunRows['acceptance'][number][]> {
  const rows = new Map<string, NightReportRunRows['acceptance'][number][]>();
  for (const part of chunks(ids)) {
    for (const row of db
      .select({ id: schema.evidence.workstreamId, detail: schema.evidence.detail })
      .from(schema.evidence)
      .where(
        and(
          eq(schema.evidence.kind, EvidenceKind.Acceptance),
          inArray(schema.evidence.workstreamId, part),
        ),
      )
      .orderBy(schema.evidence.id)
      .all()) {
      // A stored detail that does not parse says nothing, as every read of a run's evidence treats it.
      const read = AcceptanceDetail.safeParse(row.detail).data;
      if (!read) continue;
      const list = rows.get(row.id) ?? [];
      list.push({ atLanding: read.atLanding === true, criteria: read.criteria });
      rows.set(row.id, list);
    }
  }
  return rows;
}

export function readNightReportInputs(
  db: DbReader,
  window: { since: string; until: string },
): NightReportInputs {
  const lookback = new Date(Date.parse(window.since) - LOOKBACK_DAYS * DAY_MS).toISOString();
  const morning = readMorningInputs(db, window);
  const { projects } = morning;

  const tasks = db
    .select({
      id: schema.tasks.id,
      projectId: schema.tasks.projectId,
      title: schema.tasks.title,
      createdAt: schema.tasks.createdAt,
    })
    .from(schema.tasks)
    .all();
  const followUpSources = projects.flatMap((p) =>
    [...projectFollowUpSources(db, p.id)].map(([taskId, sourceTaskId]) => ({
      taskId,
      sourceTaskId,
    })),
  );

  const workstreams = db
    .select({
      id: schema.workstreams.id,
      taskId: schema.workstreams.taskId,
      projectId: schema.workstreams.projectId,
      batchId: schema.workstreams.batchId,
      state: schema.workstreams.state,
      createdAt: schema.workstreams.createdAt,
      steps: schema.workstreams.steps,
    })
    .from(schema.workstreams)
    .where(gte(schema.workstreams.updatedAt, lookback))
    .all();
  const ids = workstreams.map((w) => w.id);

  const transitions = new Map<string, NightReportRunRows['transitions'][number][]>();
  const waits = new Map<string, NightReportRunRows['waits'][number][]>();
  const gates = new Map<string, NightReportRunRows['gates'][number][]>();
  const commits = new Map<string, string[]>();
  const sessions = new Map<string, NightReportRunRows['sessions'][number][]>();
  const causes = new Map<string, (string | null)[]>();
  const batchOfRun = new Map<string, BatchId | null>(workstreams.map((w) => [w.id, w.batchId]));
  const mergedAt = new Map<string, string>();
  const push = <V>(map: Map<string, V[]>, key: string, value: V): void => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };

  for (const part of chunks(ids)) {
    for (const e of db
      .select({
        type: schema.events.type,
        id: schema.events.entityId,
        at: schema.events.at,
        to: sql<string | null>`json_extract(${schema.events.data}, '$.to')`,
        reason: sql<string | null>`json_extract(${schema.events.data}, '$.reason')`,
        waitKind: sql<string | null>`json_extract(${schema.events.data}, '$.wait.kind')`,
        durationMs: sql<number | null>`json_extract(${schema.events.data}, '$.durationMs')`,
        exitCode: sql<number | null>`json_extract(${schema.events.data}, '$.exitCode')`,
      })
      .from(schema.events)
      .where(
        and(
          eq(schema.events.entityType, 'workstream'),
          inArray(schema.events.entityId, part),
          inArray(schema.events.type, [
            EventType.WorkstreamChanged,
            EventType.WorkstreamWaitChanged,
            EventType.GateFinished,
            EventType.CommitRecorded,
          ]),
        ),
      )
      .orderBy(schema.events.seq)
      .all()) {
      if (e.type === EventType.WorkstreamChanged && e.to !== null)
        push(transitions, e.id, { at: e.at, to: e.to, reason: text(e.reason) });
      else if (e.type === EventType.WorkstreamWaitChanged)
        push(waits, e.id, { at: e.at, kind: text(e.waitKind) });
      else if (e.type === EventType.GateFinished)
        push(gates, e.id, {
          at: e.at,
          durationMs: num(e.durationMs) ?? 0,
          exitCode: num(e.exitCode),
        });
      else if (e.type === EventType.CommitRecorded) push(commits, e.id, e.at);
    }
    for (const s of db
      .select({
        id: schema.sessions.workstreamId,
        provider: schema.sessions.provider,
        limitShare: schema.sessions.limitShare,
        input: schema.sessions.inputTokens,
        output: schema.sessions.outputTokens,
      })
      .from(schema.sessions)
      .where(inArray(schema.sessions.workstreamId, part))
      .all())
      if (s.id !== null)
        push(sessions, s.id, {
          provider: s.provider,
          limitShare: s.limitShare ?? 0,
          tokens: s.input + s.output,
        });
    for (const h of db
      .select({ id: schema.handoffs.workstreamId, cause: schema.handoffs.cause })
      .from(schema.handoffs)
      .where(inArray(schema.handoffs.workstreamId, part))
      .all())
      push(causes, h.id, h.cause);
    for (const landed of db
      .select({
        id: schema.evidence.workstreamId,
        mergedAt: sql<string | null>`json_extract(${schema.evidence.detail}, '$.pr.mergedAt')`,
      })
      .from(schema.evidence)
      .where(
        and(
          eq(schema.evidence.kind, EvidenceKind.Landing),
          inArray(schema.evidence.workstreamId, part),
        ),
      )
      .orderBy(schema.evidence.id)
      .all()) {
      const batchId = batchOfRun.get(landed.id);
      // A landing without a pull request has no merge time. Times are compared as text, so one spelling.
      if (batchId && landed.mergedAt !== null)
        mergedAt.set(batchId, new Date(landed.mergedAt).toISOString());
    }
  }

  const runs: NightReportRunRows[] = workstreams.map((w) => ({
    id: w.id,
    taskId: w.taskId,
    projectId: w.projectId,
    batchId: w.batchId,
    state: w.state,
    createdAt: w.createdAt,
    shippedAtLimit: w.steps.some((step) => step.shippedAtLimit !== undefined),
    transitions: transitions.get(w.id) ?? [],
    waits: waits.get(w.id) ?? [],
    sessions: sessions.get(w.id) ?? [],
    handoffCauses: causes.get(w.id) ?? [],
    gates: gates.get(w.id) ?? [],
    commitTimes: commits.get(w.id) ?? [],
    acceptance: [],
  }));

  const shippedAt = new Map<string, string>();
  for (const e of db
    .select({
      id: schema.events.entityId,
      at: schema.events.at,
      to: sql<string | null>`json_extract(${schema.events.data}, '$.to')`,
    })
    .from(schema.events)
    .where(
      and(
        eq(schema.events.entityType, 'batch'),
        eq(schema.events.type, EventType.BatchUpdated),
        gte(schema.events.at, lookback),
        sql`json_extract(${schema.events.data}, '$.to') = 'SHIPPED'`,
      ),
    )
    .orderBy(schema.events.seq)
    .all())
    if (!shippedAt.has(e.id)) shippedAt.set(e.id, e.at);
  const batchGates = new Map<string, { command: string; exitCode: number | null }[]>();
  for (const e of db
    .select({
      id: schema.events.entityId,
      command: sql<string | null>`json_extract(${schema.events.data}, '$.command')`,
      exitCode: sql<number | null>`json_extract(${schema.events.data}, '$.exitCode')`,
    })
    .from(schema.events)
    .where(
      and(
        eq(schema.events.entityType, 'batch'),
        eq(schema.events.type, EventType.GateFinished),
        gte(schema.events.at, lookback),
      ),
    )
    .orderBy(schema.events.seq)
    .all())
    push(batchGates, e.id, { command: e.command ?? '', exitCode: num(e.exitCode) });
  const batches: NightReportBatch[] = db
    .select({
      id: schema.batches.id,
      projectId: schema.batches.projectId,
      state: schema.batches.state,
      prState: schema.batches.prState,
      prChecks: schema.batches.prChecks,
      prRequiredState: sql<string | null>`json_extract(${schema.batches.prRequired}, '$.state')`,
      gateExitCode: schema.batches.gateExitCode,
      prUrl: schema.batches.prUrl,
      autoMerge: schema.batches.autoMerge,
      ciFixOf: schema.batches.ciFixOf,
      updatedAt: schema.batches.updatedAt,
    })
    .from(schema.batches)
    .all()
    .map(({ updatedAt, ...b }) => ({
      ...b,
      prMergedAt: mergedAt.get(b.id) ?? null,
      gates: batchGates.get(b.id) ?? [],
      shippedAt: b.state === 'SHIPPED' ? (shippedAt.get(b.id) ?? updatedAt) : null,
    }));

  const { cards, assumptions, openAsks, accountUse } = morning;
  // Only a run that may be judged needs its acceptance rows: done, in a batch that landed since the window opened.
  const landedSince = new Set(
    batches
      .filter(
        (b) =>
          b.state === 'SHIPPED' &&
          [b.prMergedAt, b.shippedAt].some((at) => at !== null && at >= window.since),
      )
      .map((b) => b.id),
  );
  const acceptance = readAcceptanceRows(
    db,
    runs.flatMap((r) =>
      r.state === 'DONE' && r.batchId !== null && landedSince.has(r.batchId) ? [r.id] : [],
    ),
  );

  return {
    projects,
    tasks,
    followUpSources,
    runs: runs.map((run) => ({ ...run, acceptance: acceptance.get(run.id) ?? [] })),
    batches,
    cards,
    assumptions,
    openAsks,
    accountUse,
  };
}
