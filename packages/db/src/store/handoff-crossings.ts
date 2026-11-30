import type { SessionId, WorkstreamId } from '@10db/contracts';
import { and, eq, ne, sql } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

/** What a workstream had spent, over the sessions counted. */
export interface SpentSoFar {
  readonly calls: number;
  readonly uncachedInputTokens: number;
  readonly cacheWriteTokens: number;
  readonly cacheReadTokens: number;
  readonly outputTokens: number;
}

export interface NewHandoffCrossing extends SpentSoFar {
  readonly workstreamId: WorkstreamId;
  readonly line: number;
  readonly sessionId: SessionId;
}

/** The lines the workstream's context has crossed already. */
export function crossedLines(db: DbReader, workstreamId: WorkstreamId): number[] {
  return db
    .select({ line: schema.handoffCrossings.line })
    .from(schema.handoffCrossings)
    .where(eq(schema.handoffCrossings.workstreamId, workstreamId))
    .all()
    .map((r) => r.line);
}

/** Records the workstream's first crossing of a line; a later crossing of the same line keeps the first. */
export function recordCrossing(ctx: WriteContext, row: NewHandoffCrossing): void {
  ctx.tx
    .insert(schema.handoffCrossings)
    .values({ ...row, crossedAt: ctx.now, createdAt: ctx.now })
    .onConflictDoNothing()
    .run();
}

/** What the workstream's sessions other than `sessionId` spent, as their rows hold it. */
export function usageOfOtherSessions(
  db: DbReader,
  workstreamId: WorkstreamId,
  sessionId: SessionId,
): SpentSoFar {
  const s = schema.sessions;
  const row = db
    .select({
      calls: sql<number>`coalesce(sum(${s.calls}), 0)`,
      uncachedInputTokens: sql<number>`coalesce(sum(max(${s.inputTokens} - ${s.cacheWriteTokens}, 0)), 0)`,
      cacheWriteTokens: sql<number>`coalesce(sum(${s.cacheWriteTokens}), 0)`,
      cacheReadTokens: sql<number>`coalesce(sum(${s.cachedTokens}), 0)`,
      outputTokens: sql<number>`coalesce(sum(${s.outputTokens}), 0)`,
    })
    .from(s)
    .where(and(eq(s.workstreamId, workstreamId), ne(s.id, sessionId)))
    .get();
  return {
    calls: row?.calls ?? 0,
    uncachedInputTokens: row?.uncachedInputTokens ?? 0,
    cacheWriteTokens: row?.cacheWriteTokens ?? 0,
    cacheReadTokens: row?.cacheReadTokens ?? 0,
    outputTokens: row?.outputTokens ?? 0,
  };
}
