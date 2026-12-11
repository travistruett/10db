import { WorkstreamState } from '@10db/contracts';
import { and, eq, isNull, ne, or } from 'drizzle-orm';
import * as schema from '../schema';

/**
 * The join from a task's run to its batch, with the task joined first. A cancelled run left in the
 * batch of a pass the task is no longer in joins none: that batch says nothing of where the task
 * stands, nor of where its work is.
 */
export const batchOfRun = and(
  eq(schema.batches.id, schema.workstreams.batchId),
  or(
    ne(schema.workstreams.state, WorkstreamState.Cancelled),
    isNull(schema.batches.passId),
    eq(schema.batches.passId, schema.tasks.passId),
  ),
);
