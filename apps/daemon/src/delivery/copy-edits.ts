import type { BatchDto } from '@10db/contracts';
import { CardTier } from '../inbox';
import { listPaths } from './cards';
import { post, type DeliveryContext } from './context';
import { keptRoot, saveKept } from './kept-files';

// A batch's own copy that holds uncommitted files when it ships: what its runs left uncommitted is set
// aside, never shipped or thrown away, so the ship goes on with what they committed
// (`decisions/2026-12-07-saved-work-goes-back-whole-or-not-at-all.md`).

/** What setting aside a copy's uncommitted files reads and writes. */
export type CopyEditsContext = Pick<
  DeliveryContext,
  'git' | 'clock' | 'keptRoot' | 'inbox' | 'logger'
>;

/**
 * Copies `dirty`, the uncommitted files of the batch's own copy at `worktree`, under the kept folder,
 * checks every copy by size and SHA-256, then puts each back as the copy's branch has it (a new file is
 * removed) and posts one notice naming where they are. True once the copy is clean. False when a path
 * is a folder or a copy is not good, with nothing removed, or when a file changed after it was copied,
 * which stays as it is; the caller then stops the ship on the dirty checkout.
 */
export async function setAsideCopyEdits(
  ctx: CopyEditsContext,
  batch: Pick<BatchDto, 'id' | 'title' | 'projectId'>,
  worktree: string,
  dirty: readonly string[],
): Promise<boolean> {
  if (dirty.some((path) => path.endsWith('/'))) return false;
  const onDisk = await ctx.git.hashOnDisk(worktree, dirty);
  const present = onDisk.filter((e) => e.blob !== null).map((e) => e.path);
  let dir: string | null = null;
  try {
    if (present.length > 0)
      dir = (
        await saveKept({
          root: ctx.keptRoot ?? keptRoot(),
          name: `ship-${batch.id}`,
          worktree,
          files: present,
          at: ctx.clock.now(),
        })
      ).dir;
  } catch (error) {
    ctx.logger.warn(
      { batchId: batch.id, err: error instanceof Error ? error.message : String(error) },
      'uncommitted copy files not set aside',
    );
    return false;
  }
  const head = await ctx.git.head(worktree);
  const restored = await ctx.git.restoreFiles(
    worktree,
    dirty.map((path) => ({ path, from: head })),
    onDisk.map((e) => ({ path: e.path, blob: e.blob })),
  );
  if (restored.left.length > 0 || (await ctx.git.changedPaths(worktree)).length > 0) return false;
  ctx.logger.info({ batchId: batch.id, dir, files: dirty }, 'uncommitted copy files set aside');
  post(ctx.inbox, batch.projectId, {
    tier: CardTier.Notice,
    taskId: null,
    key: `copy-set-aside:${batch.id}`,
    tone: 'warning',
    line: `Set aside ${String(dirty.length)} uncommitted ${dirty.length === 1 ? 'file' : 'files'} to ship "${batch.title}"`,
    body: `The batch's copy held files its runs did not commit, so they are not in what ships. ${dir === null ? '10db' : `10db copied them to ${dir}, checked each copy by size and hash, then`} put each back as the branch has it:\n${listPaths(dirty)}`,
  });
  return true;
}
