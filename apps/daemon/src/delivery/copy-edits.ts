import type { BatchDto } from '@10db/contracts';
import {
  getTaskKeptWork,
  insertSystemNotice,
  listWorkstreamPlaces,
  setTaskKeptWork,
} from '@10db/db';
import { CardTier } from '../inbox';
import { listPaths } from './cards';
import { post, type DeliveryContext } from './context';
import { keptRoot, saveKept } from './kept-files';
import { KEPT_PREFIX, keptWorkRef } from './kept-work-start';

// A batch's own copy that holds uncommitted files when it ships: what its runs left uncommitted is set
// aside, never shipped or thrown away, so the ship goes on with what they committed
// (`decisions/2026-12-07-saved-work-goes-back-whole-or-not-at-all.md`,
// `decisions/2026-12-07-a-set-aside-keeps-its-tasks-saved-work.md`).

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
   * The copy still holds `dirty`; nothing in it was put back. `copied` is the kept folder that holds
   * a checked copy of each file, when the copies were made.
   */
  | { readonly cleared: false; readonly dirty: readonly string[]; readonly copied?: string };

/**
 * Copies `dirty`, the uncommitted files of the batch's own copy at `worktree`, under the kept folder,
 * checks every copy by size and SHA-256, logs the folder and posts one notice naming it, then puts
 * every file back as the copy's branch has it (a new file removed) through git, all or none. A task
 * of the batch whose saved work went back into the copy and is among them records it as saved again,
 * so its ref stays when the batch ships and its next start puts it back. Not cleared, with nothing in
 * the copy put back, when a path is a folder, a copy is not good, or a file changed after its copy.
 */
export async function setAsideCopyEdits(
  ctx: CopyEditsContext,
  batch: Pick<BatchDto, 'id' | 'title' | 'projectId'>,
  worktree: string,
  dirty: readonly string[],
): Promise<CopySetAside> {
  if (dirty.some((path) => path.endsWith('/'))) return { cleared: false, dirty };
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
    return { cleared: false, dirty };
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
  await keepSavedWorkSetAside(ctx, batch, worktree, dirty);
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
      ...(copied === undefined ? {} : { copied }),
    };
  return { cleared: true };
}

/**
 * Records as saved again the work of each task of the batch that went back into the copy, was never
 * committed and is among `dirty`: its saved-work ref still holds it, and without the record the ship
 * would take the task's work for landed and delete the ref.
 */
async function keepSavedWorkSetAside(
  ctx: CopyEditsContext,
  batch: Pick<BatchDto, 'id'>,
  worktree: string,
  dirty: readonly string[],
): Promise<void> {
  const db = ctx.state.db;
  const refs = new Set(await ctx.git.keptRefs(worktree, KEPT_PREFIX));
  const head = await ctx.git.head(worktree);
  const tasks = new Set(listWorkstreamPlaces(db, { batchId: batch.id }).map((ws) => ws.taskId));
  for (const taskId of tasks) {
    const ref = keptWorkRef(taskId);
    if (getTaskKeptWork(db, taskId) !== null || !refs.has(ref)) continue;
    const keptSha = await ctx.git.commitAt(worktree, ref);
    const keptBaseSha = (await ctx.git.mergeBase(worktree, keptSha, head)) ?? head;
    const files = await ctx.git.filesChangedBetween(worktree, keptBaseSha, keptSha);
    const set = dirty.filter((path) => files.includes(path));
    if (set.length === 0) continue;
    ctx.state.write((w) => {
      setTaskKeptWork(w, taskId, { keptSha, keptBaseSha, claims: [] });
      insertSystemNotice(
        w,
        taskId,
        `Its saved work went back into the batch's copy but was never committed, so the ship set it aside. It stays saved at ${ref} and goes back at the task's next start:\n${listPaths(set)}`,
      );
    });
  }
}
