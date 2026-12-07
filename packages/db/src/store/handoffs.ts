import {
  currentStep,
  EventType,
  mintId,
  NotFoundError,
  type HandoffCause,
  type HandoffDto,
  type HandoffId,
  type HandoffInput,
  type SessionId,
  type StepPosition,
  type WorkstreamId,
} from '@10db/contracts';
import { and, asc, desc, eq, gt } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

export interface NewHandoff {
  readonly workstreamId: WorkstreamId;
  readonly sessionId: SessionId;
  readonly content: HandoffInput;
  readonly gitHead: string;
  readonly gitChangedFiles: readonly string[];
  readonly gitCommits: readonly string[];
  /** Why the handoff was written. */
  readonly cause: HandoffCause;
}

export function insertHandoff(ctx: WriteContext, input: NewHandoff): HandoffDto {
  const { cause, ...fields } = input;
  const row: HandoffDto = {
    id: mintId('Handoff'),
    ...fields,
    gitChangedFiles: [...input.gitChangedFiles],
    gitCommits: [...input.gitCommits],
    createdAt: ctx.now,
  };
  ctx.tx
    .insert(schema.handoffs)
    .values({ ...row, cause })
    .run();
  ctx.emit({
    type: EventType.HandoffRecorded,
    entityType: 'handoff',
    entityId: row.id,
    data: { workstreamId: input.workstreamId, sessionId: input.sessionId },
  });
  return row;
}

export function getHandoff(db: DbReader, id: HandoffId): HandoffDto {
  const row = db.select().from(schema.handoffs).where(eq(schema.handoffs.id, id)).get();
  if (!row) throw new NotFoundError('handoff', id);
  return row;
}

export function latestHandoff(db: DbReader, workstreamId: WorkstreamId): HandoffDto | null {
  return (
    db
      .select()
      .from(schema.handoffs)
      .where(eq(schema.handoffs.workstreamId, workstreamId))
      .orderBy(desc(schema.handoffs.createdAt), desc(schema.handoffs.id))
      .limit(1)
      .get() ?? null
  );
}

export function handoffForSession(db: DbReader, sessionId: SessionId): HandoffDto | null {
  return (
    db
      .select()
      .from(schema.handoffs)
      .where(eq(schema.handoffs.sessionId, sessionId))
      .orderBy(desc(schema.handoffs.id))
      .limit(1)
      .get() ?? null
  );
}

/**
 * The latest handoff written in the step the workstream is on: by a session after the
 * step's floor. Sessions, not timestamps, because a step can start in the same instant a handoff lands.
 */
export function latestHandoffForStep(
  db: DbReader,
  ws: StepPosition & { readonly id: WorkstreamId },
): HandoffDto | null {
  const floor = currentStep(ws).sessionFloor;
  const row = db
    .select({ handoff: schema.handoffs })
    .from(schema.handoffs)
    .innerJoin(schema.sessions, eq(schema.sessions.id, schema.handoffs.sessionId))
    .where(and(eq(schema.handoffs.workstreamId, ws.id), gt(schema.sessions.sequence, floor)))
    .orderBy(desc(schema.sessions.sequence), desc(schema.handoffs.id))
    .limit(1)
    .get();
  return row?.handoff ?? null;
}

/**
 * A handoff with the cause 10db recorded for it (null on one written before causes were kept), and its
 * session's peak context in tokens and the last share of its window it measured.
 */
export type StepHandoff = HandoffDto & {
  readonly cause: HandoffCause | null;
  readonly peakContextTokens: number | null;
  readonly contextPct: number | null;
};

/**
 * The handoffs written in the step the workstream is on, oldest first (by sessions after the step's floor),
 * and the last one written before it.
 */
export function handoffsOfStep(
  db: DbReader,
  ws: StepPosition & { readonly id: WorkstreamId },
): { readonly before: StepHandoff | null; readonly inStep: readonly StepHandoff[] } {
  // A retry starts the step's count again: its floor moves past the sessions before it.
  const step = currentStep(ws);
  const floor = Math.max(step.sessionFloor, step.retryFloor ?? 0);
  const rows = db
    .select({
      handoff: schema.handoffs,
      sequence: schema.sessions.sequence,
      peak: schema.sessions.peakContextTokens,
      pct: schema.sessions.contextPct,
    })
    .from(schema.handoffs)
    .innerJoin(schema.sessions, eq(schema.sessions.id, schema.handoffs.sessionId))
    .where(eq(schema.handoffs.workstreamId, ws.id))
    .orderBy(asc(schema.sessions.sequence), asc(schema.handoffs.id))
    .all()
    .map((row) => ({
      sequence: row.sequence,
      handoff: { ...row.handoff, peakContextTokens: row.peak, contextPct: row.pct },
    }));
  return {
    before: rows.filter((row) => row.sequence <= floor).at(-1)?.handoff ?? null,
    inStep: rows.filter((row) => row.sequence > floor).map((row) => row.handoff),
  };
}
