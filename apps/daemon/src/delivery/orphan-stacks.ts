import { existsSync } from 'node:fs';
import { CopyId } from '@10db/contracts';
import { deleteAppSetting, listAppSettings, setAppSetting } from '@10db/db';
import { z } from 'zod';
import { removeCopyStack, type CopyStacks } from '../sandbox';
import type { DeliveryContext } from './context';

/**
 * The compose stacks of copies that were retired while Docker could not be read: each is noted when its copy
 * goes, and removed once the engine answers again.
 */
const OrphanStack = z.object({ copyId: CopyId, project: z.string().min(1) });
type OrphanStack = z.infer<typeof OrphanStack>;

const ORPHAN_STACK_PREFIX = 'orphan-stack:';
const orphanStackKey = (copyId: CopyId): string => `${ORPHAN_STACK_PREFIX}${copyId}`;

export function recordOrphanStack(state: DeliveryContext['state'], stack: OrphanStack): void {
  state.write((w) => {
    setAppSetting(w, orphanStackKey(stack.copyId), stack);
  });
}

export function forgetOrphanStack(state: DeliveryContext['state'], copyId: CopyId): void {
  state.write((w) => {
    deleteAppSetting(w, orphanStackKey(copyId));
  });
}

/**
 * Whether no copy stands behind the stack any more: every container names a compose folder that is gone.
 * Removing a stack takes its volumes, so a copy that is kept, being retried or cut again is left alone.
 */
async function abandoned(stacks: CopyStacks, project: string): Promise<boolean> {
  const { containers, engineDown } = await stacks.containersOf(project);
  return !engineDown && containers.every((c) => c.workingDir !== null && !existsSync(c.workingDir));
}

/**
 * Removes each noted stack that no copy stands behind, and drops its note once nothing of it is left. A stack
 * that can't be listed or removed keeps its note for the next sweep. Does nothing in a daemon without Docker.
 */
export async function sweepOrphanStacks(
  ctx: Pick<DeliveryContext, 'state' | 'logger' | 'copyStacks' | 'composeEngine'>,
  signal: AbortSignal,
): Promise<void> {
  const { copyStacks: stacks, composeEngine: compose } = ctx;
  if (stacks === undefined || compose === undefined) return;
  // Read through a call so a stop that came during an await isn't narrowed away.
  const stopped = (): boolean => signal.aborted;
  for (const { key, value } of listAppSettings(ctx.state.db, ORPHAN_STACK_PREFIX)) {
    if (stopped()) return;
    const parsed = OrphanStack.safeParse(value);
    if (!parsed.success) {
      ctx.logger.warn({ key }, 'a left copy stack could not be read');
      continue;
    }
    const { copyId, project } = parsed.data;
    try {
      if (!(await abandoned(stacks, project))) continue;
      const removed = await removeCopyStack({ stacks, compose }, { project, folder: null });
      if (removed.kind === 'failed')
        ctx.logger.warn(
          { copyId, failures: removed.failures },
          'a left copy stack was not removed',
        );
      if (removed.kind === 'failed' || removed.kind === 'engine_down') continue;
      // A stop may have closed the store while the engine worked; the next start drops the note.
      if (stopped()) return;
      forgetOrphanStack(ctx.state, copyId);
      ctx.logger.info({ copyId, project }, 'a left copy stack is gone');
    } catch (error) {
      ctx.logger.warn(
        { copyId, err: error instanceof Error ? error.message : String(error) },
        'a left copy stack was not removed',
      );
    }
  }
}
