import { sql } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

/** One model's latest replay of one decision. */
export type JudgeReplayRow = typeof schema.judgeReplays.$inferSelect;

/** Replaces what the model's earlier replay of the decision found. */
export function saveJudgeReplay(ctx: WriteContext, row: JudgeReplayRow): void {
  ctx.tx
    .insert(schema.judgeReplays)
    .values(row)
    .onConflictDoUpdate({
      target: [schema.judgeReplays.decision, schema.judgeReplays.model],
      set: row,
    })
    .run();
}

/** One row per decision and model ever replayed, so the list stays as small as the model list. */
export function listJudgeReplays(db: DbReader): JudgeReplayRow[] {
  return db
    .select()
    .from(schema.judgeReplays)
    .orderBy(sql`${schema.judgeReplays.decision}, ${schema.judgeReplays.name}`)
    .all();
}
