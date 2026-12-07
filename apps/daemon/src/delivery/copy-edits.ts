import type { BatchDto } from '@10db/contracts';
import { CardTier } from '../inbox';
import { listPaths } from './cards';
import { post, type DeliveryContext } from './context';
import { keptRoot, saveKept } from './kept-files';

// A batch's own copy that holds uncommitted files when it ships: what its runs left uncommitted is set
// aside, never shipped or thrown away, so the ship goes on with what they committed
// (`decisions/2026-12-07-saved-work-goes-back-whole-or-not-at-all.md`,
// `decisions/2026-12-07-a-set-aside-keeps-its-tasks-saved-work.md`). Saved work among them is settled
// when the batch ends (`kept-work-landing.ts`,
// `decisions/2026-12-07-saved-work-is-judged-by-what-shipped.md`).

/** What setting aside a copy's uncommitted files reads and writes. */
export type CopyEditsContext = Pick<
  DeliveryContext,
  'state' | 'git' | 'clock' | 'keptRoot' | 'inbox' | 'logger'
>;

/** What setting aside came to. */
export type CopySetAside =
  /** The copy is clean: the ship goes on. */
  | { readonly cleared: true }
  /**
   * The copy still holds `dirty`. `reverted` is true when every file was put back and something
   * changed the copy again; otherwise nothing in it was put back. `copied` is the kept folder that
   * holds a checked copy of each file, when the copies were made.
   */
  | {
      readonly cleared: false;
      readonly dirty: readonly string[];
      readonly reverted: boolean;
      readonly copied?: string;
    };

/**
 * Copies `dirty`, the uncommitted files of the batch's own copy at `worktree`, under the kept folder,
 * checks every copy by size and SHA-256, logs the folder and posts one notice naming it, then puts
 * every file back as the copy's branch has it (a new file removed) through git, all or none. Not
 * cleared, with nothing in the copy put back, when a path is a folder, a copy is not good, or a file
 * changed after its copy.
 */
export async function setAsideCopyEdits(
  ctx: CopyEditsContext,
  batch: Pick<BatchDto, 'id' | 'title' | 'projectId'>,
  worktree: string,
  dirty: readonly string[],
): Promise<CopySetAside> {
  if (dirty.some((path) => path.endsWith('/'))) return { cleared: false, dirty, reverted: false };
  const onDisk = await ctx.git.hashOnDisk(worktree, dirty);
  const present = onDisk.filter((e) => e.blob !== null).map((e) => e.path);
  let copied: string | undefined;
  try {
    if (present.length > 0)
      copied = (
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
    return { cleared: false, dirty, reverted: false };
  }
  ctx.logger.info(
    { batchId: batch.id, dir: copied, files: dirty },
    'uncommitted copy files copied',
  );
  const gone = dirty.filter((path) => !present.includes(path));
  post(ctx.inbox, batch.projectId, {
    tier: CardTier.Notice,
    taskId: null,
    key: `copy-set-aside:${batch.id}`,
    tone: 'warning',
    line: `Set aside ${String(dirty.length)} uncommitted ${dirty.length === 1 ? 'file' : 'files'} to ship "${batch.title}"`,
    body:
      `The batch's copy held files its runs did not commit, so they are not in what ships.` +
      (copied === undefined
        ? ''
        : ` 10db copied these to ${copied} and checked each copy by size and hash:\n${listPaths(present)}`) +
      (gone.length === 0 ? '' : `\nThese were deleted in the copy:\n${listPaths(gone)}`) +
      `\n\n10db then puts each back as the branch has it; if it can't, it puts none back and the ship stops with a card.`,
  });
  const head = await ctx.git.head(worktree);
  const restored = await ctx.git.restoreAllFiles(
    worktree,
    head,
    onDisk.map((e) => ({ path: e.path, blob: e.blob })),
  );
  const still = await ctx.git.changedPaths(worktree);
  if (!restored || still.length > 0)
    return {
      cleared: false,
      dirty: still.length > 0 ? still : dirty,
      reverted: restored,
      ...(copied === undefined ? {} : { copied }),
    };
  return { cleared: true };
}
