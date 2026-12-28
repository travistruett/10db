import { z } from 'zod';
import { BatchId, WorkstreamId } from './ids';

/**
 * What stopped: a batch's ship gate, a run's retries, a run's recovery, a pull request's CI fixes,
 * a run that stalled again after its one restart, or a run that made no changes at all. `unproven` is kept to read the
 * closed cards of an earlier 10db: checks a landed run left open show on its task, and are never a card.
 */
export const OutOfMovesKind = {
  Gate: 'gate',
  Run: 'run',
  Recovery: 'recovery',
  Ci: 'ci',
  Stall: 'stall',
  NothingBuilt: 'nothing_built',
  Unproven: 'unproven',
} as const;
export type OutOfMovesKind = (typeof OutOfMovesKind)[keyof typeof OutOfMovesKind];

/**
 * The detail of an out-of-moves card. `outside` is set on a gate card raised because the gate failed twice
 * outside the batch.
 */
export const OutOfMovesDetail = z.object({
  kind: z.enum(OutOfMovesKind),
  more: z.number().int().positive(),
  batchId: BatchId.nullable(),
  workstreamId: WorkstreamId.nullable(),
  outside: z.boolean().optional(),
});
export type OutOfMovesDetail = z.infer<typeof OutOfMovesDetail>;
