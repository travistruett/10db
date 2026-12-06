import { z } from 'zod';
import { RequiredChecksState } from './states';

/**
 * One required check that is failing or pending. `jobId` and `runId` come from an Actions job link
 * and are null for a check with no Actions job.
 */
export const RequiredCheckJobDto = z.object({
  name: z.string(),
  link: z.string().nullable(),
  jobId: z.string().nullable(),
  runId: z.string().nullable(),
  description: z.string().nullable(),
});
export type RequiredCheckJobDto = z.infer<typeof RequiredCheckJobDto>;

/** What the watch last read of a pull request's required checks (CI-decides spec §4). */
export const RequiredChecksDto = z.object({
  state: z.enum(RequiredChecksState),
  failing: z.array(RequiredCheckJobDto),
  pending: z.array(RequiredCheckJobDto),
  /** The cancelled ones; rows stored before this field existed have none. */
  cancelled: z.array(RequiredCheckJobDto).default([]),
  /** The head commit this was read at; null on a row stored before it was kept. */
  head: z.string().nullable().optional(),
});
export type RequiredChecksDto = z.infer<typeof RequiredChecksDto>;
/** The same as a stored row holds it: rows written before `cancelled` existed lack the field. */
export type StoredRequiredChecks = z.input<typeof RequiredChecksDto>;
