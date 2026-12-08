import {
  AccountKind,
  currentStep,
  EventType,
  isMetered,
  mintId,
  NotFoundError,
  type AccountId,
  type Effort,
  type Provider,
  type SessionId,
  type SessionMode,
  type StepPosition,
  ConversationOwnerKind,
  type ConversationId,
  type ShapeId,
  type WorkstreamId,
} from '@10db/contracts';
import { and, asc, count, desc, eq, gt, gte, isNotNull, isNull, sql } from 'drizzle-orm';
import * as schema from '../schema';
import { listAccountModels } from './account-models';
import { getAccountRow } from './accounts';
import { planOfConversation } from './shapes';
import type { DbReader, WriteContext } from './store';

export type SessionRow = typeof schema.sessions.$inferSelect;

/** A lane's session: the session runs its workstream. */
export type LaneSessionRow = SessionRow & { readonly workstreamId: WorkstreamId };

/** Whether the session runs a lane's workstream, rather than only a conversation. */
export function isLaneSession(row: SessionRow): row is LaneSessionRow {
  return row.workstreamId !== null;
}

/**
 * A session is inserted for a workstream (a lane) or for a conversation (Plan's). A lane of a task
 * with a thread also names its task's conversation, which the insert finds.
 */
type SessionOwner =
  | { readonly workstreamId: WorkstreamId; readonly conversationId?: undefined }
  | { readonly conversationId: ConversationId; readonly workstreamId?: undefined };

export type NewSession = SessionOwner & NewSessionFields;

interface NewSessionFields {
  readonly provider: Provider;
  readonly model: string;
  readonly effort: Effort;
  readonly mode: SessionMode;
  readonly mcpTokenHash: string;
  /** See `sessions.briefed`; a resumed session copies it from the session it continues. */
  readonly briefed?: boolean;
  /** Copied from the session a resumed session continues; see `sessions.briefingBaselinePct`. */
  readonly briefingBaselinePct?: number | null;
  /** The account the session launches on; absent, the project's current account. */
  readonly accountId?: AccountId;
  /** The row's id, when the caller minted it to prepare the session before the row is written. */
  readonly id?: SessionId;
  /**
   * The session counts against the project's daily ceiling: its run is one 10db started itself, or
   * 10db is re-running it. The insert then ends the re-run mark, so only this one session counts for it.
   */
  readonly selfStarted?: boolean;
  /** See `sessions.harnessSettings`; absent records none. */
  readonly harnessSettings?: string | null;
}

/** The account of the project the session works for: through its workstream, or its conversation. */
function projectOwner(ctx: WriteContext, input: SessionOwner) {
  const columns = { accountId: schema.projects.accountId, kind: schema.accounts.kind };
  if (input.workstreamId !== undefined) {
    const owner = ctx.tx
      .select(columns)
      .from(schema.workstreams)
      .innerJoin(schema.projects, eq(schema.projects.id, schema.workstreams.projectId))
      .innerJoin(schema.accounts, eq(schema.accounts.id, schema.projects.accountId))
      .where(eq(schema.workstreams.id, input.workstreamId))
      .get();
    if (!owner) throw new NotFoundError('workstream', input.workstreamId);
    return owner;
  }
  const owner = ctx.tx
    .select(columns)
    .from(schema.conversations)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.conversations.projectId))
    .innerJoin(schema.accounts, eq(schema.accounts.id, schema.projects.accountId))
    .where(eq(schema.conversations.id, input.conversationId))
    .get();
  if (!owner) throw new NotFoundError('conversation', input.conversationId);
  return owner;
}

/** The plan whose chat's conversation the session runs; null for a session of no plan, or of no conversation. */
export function sessionShapeId(db: DbReader, row: SessionRow): ShapeId | null {
  return row.conversationId === null ? null : planOfConversation(db, row.conversationId);
}

/** The conversation of the workstream's task's thread, which its lane session runs; null for none. */
function laneConversation(ctx: WriteContext, workstreamId: WorkstreamId): ConversationId | null {
  const row = ctx.tx
    .select({ id: schema.conversations.id })
    .from(schema.workstreams)
    .innerJoin(
      schema.conversations,
      and(
        eq(schema.conversations.ownerKind, ConversationOwnerKind.Task),
        eq(schema.conversations.ownerId, schema.workstreams.taskId),
      ),
    )
    .where(eq(schema.workstreams.id, workstreamId))
    .get();
  return row?.id ?? null;
}

export function insertSession(ctx: WriteContext, input: NewSession): SessionRow {
  const { workstreamId, conversationId, id, ...fields } = input;
  const prior = ctx.tx
    .select({ n: count() })
    .from(schema.sessions)
    .where(
      workstreamId !== undefined
        ? eq(schema.sessions.workstreamId, workstreamId)
        : eq(schema.sessions.conversationId, conversationId),
    )
    .get();
  // A project can move while a session waits for its start, so the runner names the account it launched on.
  const owner =
    input.accountId === undefined
      ? projectOwner(ctx, input)
      : { accountId: input.accountId, kind: getAccountRow(ctx.tx, input.accountId).kind };
  const row: SessionRow = {
    id: id ?? mintId('Session'),
    ...fields,
    workstreamId: workstreamId ?? null,
    conversationId: conversationId ?? laneConversation(ctx, workstreamId),
    accountId: owner.accountId,
    briefed: input.briefed ?? false,
    briefingBaselinePct: input.briefingBaselinePct ?? null,
    selfStarted: input.selfStarted ?? false,
    limitShare: null,
    harnessSettings: input.harnessSettings ?? null,
    sequence: (prior?.n ?? 0) + 1,
    providerSessionId: null,
    pid: null,
    pidStart: null,
    startedAt: ctx.now,
    endedAt: null,
    exitReason: null,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    cacheWriteTokens: 0,
    calls: 0,
    peakContextTokens: null,
    keepReason: null,
    reorientCalls: null,
    reorientMs: null,
    // A subscription's dollars are not real money, so its cost stays null.
    costUsd: isMetered(owner.kind) ? 0 : null,
    contextPct: null,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  ctx.tx.insert(schema.sessions).values(row).run();
  return row;
}

/** Records the share of the plan's limit the session has used so far; null when it has too little to say. */
export function setSessionLimitShare(
  ctx: WriteContext,
  id: SessionId,
  limitShare: number | null,
): void {
  ctx.tx
    .update(schema.sessions)
    .set({ limitShare, updatedAt: ctx.now })
    .where(eq(schema.sessions.id, id))
    .run();
}

/**
 * Why the session's conversation kept its context. A conversation keeps once, so a session that
 * resumes it carries the reason over.
 */
export function setKeepReason(ctx: WriteContext, sessionId: SessionId, reason: string): void {
  ctx.tx
    .update(schema.sessions)
    .set({ keepReason: reason, updatedAt: ctx.now })
    .where(eq(schema.sessions.id, sessionId))
    .run();
}

/** `pidStart` is the OS start time of `pid`; recovery signals the pid only while it still matches. */
export function markSessionStarted(
  ctx: WriteContext,
  id: SessionId,
  providerSessionId: string,
  pid: number | null,
  pidStart: string | null = null,
): void {
  ctx.tx
    .update(schema.sessions)
    .set({ providerSessionId, pid, pidStart, updatedAt: ctx.now })
    .where(eq(schema.sessions.id, id))
    .run();
  // A lane's session names its run, so a client patches the run's row (its session count) from the event.
  ctx.emit({
    type: EventType.SessionStarted,
    entityType: 'session',
    entityId: id,
    data: { providerSessionId, workstreamId: getSession(ctx.tx, id).workstreamId },
  });
}

export function updateSessionUsage(
  ctx: WriteContext,
  id: SessionId,
  patch: Partial<
    Pick<
      SessionRow,
      | 'inputTokens'
      | 'outputTokens'
      | 'cachedTokens'
      | 'cacheWriteTokens'
      | 'calls'
      | 'contextPct'
      | 'briefingBaselinePct'
      | 'peakContextTokens'
      | 'reorientCalls'
      | 'reorientMs'
    >
  > & { readonly costUsd?: number },
): void {
  const { costUsd, ...rest } = patch;
  ctx.tx
    .update(schema.sessions)
    .set({
      ...rest,
      // The cost never lands on a session whose cost is null (a subscription).
      ...(costUsd === undefined
        ? {}
        : {
            costUsd: sql`case when ${schema.sessions.costUsd} is null then null else ${costUsd} end`,
          }),
      updatedAt: ctx.now,
    })
    .where(eq(schema.sessions.id, id))
    .run();
}

/**
 * Sets an OpenRouter session's cost to its tokens at the price its account's list gives the model, per million
 * tokens. The session's input tokens exclude the cached ones, which are charged at `cacheReadPrice`, else as
 * input (an overestimate). Codex reports tokens, not dollars, so this is the session's only cost. A session on
 * another kind, or on a model the list gives no price, keeps what it has.
 */
export function priceSessionAtListing(
  ctx: WriteContext,
  id: SessionId,
  cacheReadPrice?: (accountId: AccountId, launchId: string) => number | undefined,
): void {
  const session = getSession(ctx.tx, id);
  if (getAccountRow(ctx.tx, session.accountId).kind !== AccountKind.OpenRouter) return;
  const listed = listAccountModels(ctx.tx, session.accountId).find(
    (m) => m.launchId === session.model || m.model === session.model,
  );
  if (listed === undefined || listed.inputPrice === null || listed.outputPrice === null) return;
  const cached = cacheReadPrice?.(session.accountId, listed.launchId) ?? listed.inputPrice;
  const costUsd =
    (session.inputTokens * listed.inputPrice +
      session.cachedTokens * cached +
      session.outputTokens * listed.outputPrice) /
    1_000_000;
  ctx.tx
    .update(schema.sessions)
    .set({ costUsd, updatedAt: ctx.now })
    .where(eq(schema.sessions.id, id))
    .run();
}

export function endSession(ctx: WriteContext, id: SessionId, exitReason: string): void {
  const result = ctx.tx
    .update(schema.sessions)
    .set({ endedAt: ctx.now, exitReason, updatedAt: ctx.now })
    .where(and(eq(schema.sessions.id, id), isNull(schema.sessions.endedAt)))
    .run();
  if (result.changes > 0)
    ctx.emit({
      type: EventType.SessionEnded,
      entityType: 'session',
      entityId: id,
      data: { exitReason, workstreamId: getSession(ctx.tx, id).workstreamId },
    });
}

/**
 * The dollars a conversation's sessions cost together; null when none has a cost (a subscription's,
 * whose dollars are not real money).
 */
export function conversationCostUsd(db: DbReader, conversationId: ConversationId): number | null {
  const row = db
    .select({ total: sql<number | null>`sum(${schema.sessions.costUsd})` })
    .from(schema.sessions)
    .where(eq(schema.sessions.conversationId, conversationId))
    .get();
  return row?.total ?? null;
}

/** The account and start of the conversation's newest `count` sessions, newest first. */
export function lastConversationSessions(
  db: DbReader,
  conversationId: ConversationId,
  count: number,
): { accountId: AccountId; startedAt: string }[] {
  return db
    .select({ accountId: schema.sessions.accountId, startedAt: schema.sessions.startedAt })
    .from(schema.sessions)
    .where(eq(schema.sessions.conversationId, conversationId))
    .orderBy(desc(schema.sessions.sequence))
    .limit(count)
    .all();
}

/** Ends every session of the conversation that has not ended, as a restart finds them; answers how many. */
export function endConversationSessions(
  ctx: WriteContext,
  conversationId: ConversationId,
  exitReason: string,
): number {
  const live = ctx.tx
    .select({ id: schema.sessions.id })
    .from(schema.sessions)
    .where(and(eq(schema.sessions.conversationId, conversationId), isNull(schema.sessions.endedAt)))
    .all();
  for (const row of live) endSession(ctx, row.id, exitReason);
  return live.length;
}

export function getSession(db: DbReader, id: SessionId): SessionRow {
  const row = db.select().from(schema.sessions).where(eq(schema.sessions.id, id)).get();
  if (!row) throw new NotFoundError('session', id);
  return row;
}

/** The session an MCP token belongs to, if that session is still live. */
export function getLiveSessionByTokenHash(db: DbReader, hash: string): SessionRow | undefined {
  return db
    .select()
    .from(schema.sessions)
    .where(and(eq(schema.sessions.mcpTokenHash, hash), isNull(schema.sessions.endedAt)))
    .get();
}

/** The latest session of the workstream that ran the provider conversation `providerSessionId`. */
export function getSessionByProviderId(
  db: DbReader,
  workstreamId: WorkstreamId,
  providerSessionId: string,
): SessionRow | undefined {
  return db
    .select()
    .from(schema.sessions)
    .where(
      and(
        eq(schema.sessions.workstreamId, workstreamId),
        eq(schema.sessions.providerSessionId, providerSessionId),
      ),
    )
    .orderBy(desc(schema.sessions.sequence))
    .get();
}

/**
 * The newest session of a conversation that ran the provider thread `providerSessionId`: the account and
 * harness the thread belongs to, which a takeover's terminal and servers must run on.
 */
export function getSessionOfConversationThread(
  db: DbReader,
  conversationId: ConversationId,
  providerSessionId: string,
): SessionRow | undefined {
  return db
    .select()
    .from(schema.sessions)
    .where(
      and(
        eq(schema.sessions.conversationId, conversationId),
        eq(schema.sessions.providerSessionId, providerSessionId),
      ),
    )
    .orderBy(desc(schema.sessions.sequence))
    .get();
}

export function listSessions(db: DbReader, workstreamId: WorkstreamId): SessionRow[] {
  return db
    .select()
    .from(schema.sessions)
    .where(eq(schema.sessions.workstreamId, workstreamId))
    .orderBy(asc(schema.sessions.sequence))
    .all();
}

/**
 * When the first session of the run's current step started (the first after the step's `sessionFloor`);
 * undefined when the step has none yet.
 */
export function stepStartedAt(
  db: DbReader,
  ws: StepPosition & { readonly id: WorkstreamId },
): string | undefined {
  return db
    .select({ startedAt: schema.sessions.startedAt })
    .from(schema.sessions)
    .where(
      and(
        eq(schema.sessions.workstreamId, ws.id),
        gt(schema.sessions.sequence, currentStep(ws).sessionFloor),
      ),
    )
    .orderBy(asc(schema.sessions.sequence))
    .limit(1)
    .get()?.startedAt;
}

/** More consecutive unsent starts than this are never told apart: the breaker acts at three. */
const UNSENT_READ_LIMIT = 50;

/** The account's sessions ended `crashed:unsent` since the last that ended otherwise, none before `sinceIso`. */
export function consecutiveUnsentStarts(
  db: DbReader,
  accountId: AccountId,
  sinceIso: string | null,
): number {
  const ended = db
    .select({ exitReason: schema.sessions.exitReason })
    .from(schema.sessions)
    .where(
      and(
        eq(schema.sessions.accountId, accountId),
        isNotNull(schema.sessions.endedAt),
        ...(sinceIso === null ? [] : [gte(schema.sessions.endedAt, sinceIso)]),
      ),
    )
    .orderBy(desc(schema.sessions.endedAt), desc(schema.sessions.startedAt))
    .limit(UNSENT_READ_LIMIT)
    .all();
  let unsent = 0;
  for (const row of ended) {
    if (row.exitReason !== 'crashed:unsent') break;
    unsent += 1;
  }
  return unsent;
}
