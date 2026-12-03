import type { WorkstreamId } from '@10db/contracts';
import {
  deleteAppSetting,
  getAppSetting,
  setAppSetting,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import { ComposeStackSchema, withStacks, type ComposeStack } from './compose-stacks';

/**
 * The compose projects each task run started, kept until the task lands or is retired. They are the
 * marks the session's end records: only what its own checks tied to the session.
 */

const StacksSchema = z.array(ComposeStackSchema);

export const composeStacksKey = (workstreamId: WorkstreamId): string =>
  `compose_stacks.${workstreamId}`;

/** The stacks recorded for a run; what is stored and does not parse counts as none. */
export function recordedStacks(db: DbReader, workstreamId: WorkstreamId): ComposeStack[] {
  const parsed = StacksSchema.safeParse(getAppSetting(db, composeStacksKey(workstreamId)));
  return parsed.success ? parsed.data : [];
}

/** Adds `stacks` to the run's record, each once. */
export function recordStacks(
  write: WriteContext,
  workstreamId: WorkstreamId,
  stacks: readonly ComposeStack[],
): void {
  if (stacks.length === 0) return;
  const all = withStacks(recordedStacks(write.tx, workstreamId), stacks);
  setAppSetting(write, composeStacksKey(workstreamId), all);
}

/** Keeps only `left` in the run's record; none left drops it. */
export function keepStacks(
  write: WriteContext,
  workstreamId: WorkstreamId,
  left: readonly ComposeStack[],
): void {
  if (left.length === 0) deleteAppSetting(write, composeStacksKey(workstreamId));
  else setAppSetting(write, composeStacksKey(workstreamId), [...left]);
}
