import { getAppSetting, setAppSetting, type DbReader, type WriteContext } from '@10db/db';
import { z } from 'zod';

/** The batches a restore brought to this Mac whose worktrees are still to be made here. */
const COPIES_TO_REMAKE_KEY = 'restore.copies_to_remake';
const CopiesToRemake = z.object({ batchIds: z.array(z.string()) });

/** The batches still waiting for a worktree; a value 10db can't read names none. */
export function copiesToRemake(db: DbReader): ReadonlySet<string> {
  const stored = CopiesToRemake.safeParse(getAppSetting(db, COPIES_TO_REMAKE_KEY));
  return new Set(stored.success ? stored.data.batchIds : []);
}

export function noteCopiesToRemake(ctx: WriteContext, batchIds: readonly string[]): void {
  setAppSetting(ctx, COPIES_TO_REMAKE_KEY, { batchIds: [...batchIds] });
}
