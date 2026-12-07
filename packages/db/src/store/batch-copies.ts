import { and, eq, exists, isNotNull, or, sql, type SQL } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader } from './store';

/**
 * Whether a workstream's batch has a separate copy, for a query that selects from workstreams. It
 * answers as the daemon's `copyIdForBatch` gives a copy id: a local copy's journal, a pull-request
 * copy's row, retired or not, or a pass that has a copy.
 */
export function runInCopy(db: DbReader): SQL<boolean> {
  const batchId = schema.workstreams.batchId;
  const found = or(
    exists(
      db
        .select({ one: schema.localCopies.batchId })
        .from(schema.localCopies)
        .where(eq(schema.localCopies.batchId, batchId)),
    ),
    exists(
      db
        .select({ one: schema.pullRequestCopies.batchId })
        .from(schema.pullRequestCopies)
        .where(eq(schema.pullRequestCopies.batchId, batchId)),
    ),
    exists(
      db
        .select({ one: schema.passes.id })
        .from(schema.passes)
        .where(and(eq(schema.passes.batchId, batchId), isNotNull(schema.passes.copyId))),
    ),
  );
  return sql`${found}`.mapWith(Boolean);
}
