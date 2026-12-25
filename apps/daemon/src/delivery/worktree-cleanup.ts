import { BatchState, type BatchDto, type BatchId, type ProjectDto } from '@10db/contracts';
import {
  clearWorktreePath,
  deleteAppSetting,
  getBatch,
  getProject,
  listWorkstreams,
} from '@10db/db';
import {
  existsAsEntry,
  GitTrustError,
  WorktreeNotOursError,
  worktreePinKey,
  type Git,
} from '../git';
import { settleBranch } from './branch-cleanup';
import { looseWork } from './build-output';
import { removeStagedCiLogs } from './ci-fix-logs';
import { removeComposeStacks } from './compose-stack-removal';
import { baseConflictKey, baseKeptKey, keptWorktreeKey, worktreeCards } from './cards';
import { hideNotices, raise, showNotice, withdraw, type DeliveryContext } from './context';
import { baseNotices, NOTICE_KEY } from './notices';
import { installedLockfileKey } from './installed-lockfile';
import { mergeRef, startRef } from './start-refs';
import { removeIfEmptyDirectory } from './worktree-leftover';
import { announceSaved, saveLeftovers, sentUpBy, type Leftovers } from './worktree-save';
import { withWorktreeLock } from './worktree-lock';

/**
 * States in which no workstream of the batch can run again, so its worktree may go: once the path is
 * cleared, `checkoutOf` answers the main checkout.
 */
export const FINISHED: readonly BatchState[] = [
  BatchState.Shipped,
  BatchState.Closed,
  BatchState.Abandoned,
];

export type Retirement =
  /** Removed (or found gone), the pin dropped and the path cleared. */
  | { readonly kind: 'retired' }
  /** Nothing to do: no path, or a batch whose work may still run. */
  | { readonly kind: 'nothing' }
  /**
   * Kept, its path still set, with a card: an ABANDONED batch's worktree with uncommitted changes,
   * any finished batch's worktree with git-ignored files 10db didn't seed, or one git lists as 10db's
   * whose git dir 10db won't read through (no paths), which may hold either.
   */
  | {
      readonly kind: 'kept';
      readonly reason: 'changes' | 'ignored' | 'unreadable';
      readonly paths: readonly string[];
    }
  /** An ABANDONED batch's worktree git won't trust: kept unread (the trust card explains). */
  | { readonly kind: 'untrusted' };

/**
 * After SHIPPED, CLOSED or ABANDONED, when no workstream of the batch can run again: remove the
 * worktree, settle the branch of a CLOSED or ABANDONED batch (`settleBranch`), then drop the pin and
 * clear `worktree_path` in one transaction. An ABANDONED batch's worktree is removed only when it
 * is clean, and any finished one only when it holds no git-ignored file outside the seeded
 * directories other than build output, such as a hand-made `.env`; both are checked here so no
 * caller can remove them, and a kept worktree raises a card naming what it holds. Unless the
 * worktree-leftovers rule asks, what such a worktree holds that is found nowhere else is first
 * saved under the kept folder and verified (`saveLeftovers`), and then it is removed with no card;
 * a failed copy keeps it and its card. Removal withdraws those cards. The clear is last, so recovery re-runs every earlier step after a crash.
 * Safe to repeat; a no-op once cleared. Holds the batch's worktree lock. `discard` is the builder's
 * Remove worktree answer on a kept worktree's card: it skips those two checks and removes what they
 * kept, uncommitted changes and git-ignored files included.
 */
export async function retireWorktree(
  ctx: DeliveryContext,
  batchId: BatchId,
  discard = false,
): Promise<Retirement> {
  return withWorktreeLock(batchId, () => retire(ctx, batchId, discard));
}

async function retire(
  ctx: DeliveryContext,
  batchId: BatchId,
  discard: boolean,
): Promise<Retirement> {
  const batch = getBatch(ctx.state.db, batchId);
  const path = batch.worktreePath;
  // First, so a crash after the worktree is gone still finds the record; what the lanes' compose
  // projects held, and a fix's staged CI logs, are no one's once the batch is over, whether or not
  // the worktree stays.
  if (FINISHED.includes(batch.state)) {
    removeStagedCiLogs(ctx.worktreeRoot, batchId, ctx.logger);
    await removeComposeStacks(ctx, batch);
  }
  if (path === null || !FINISHED.includes(batch.state)) return { kind: 'nothing' };
  const project = getProject(ctx.state.db, batch.projectId);
  const main = project.repoPath;
  if (discard) return removeWorktreeAndSettle(ctx, batch, project, path);
  const save = (changed: readonly string[], ignored: readonly string[]): Promise<Leftovers> =>
    saveLeftovers(ctx, project, {
      name: batchId,
      path,
      changed,
      ignored,
      at: ctx.clock.now(),
    });
  // A pass's copy that shipped at its close can hold what a Leave Out or a take-out left: saved like an
  // abandoned one's, never removed over.
  if (
    (batch.state === BatchState.Abandoned || batch.state === BatchState.Shipped) &&
    existsAsEntry(path)
  ) {
    let saved: Extract<Leftovers, { kind: 'saved' }> | null = null;
    try {
      const changed = await ctx.git.changedPaths(path);
      if (changed.length > 0) {
        const ignored = await unseededIgnoredFiles(ctx.git, main, path, project.worktreeSeed);
        const outcome = ignored === null ? null : await save(changed, ignored);
        if (outcome?.kind !== 'saved') {
          raise(ctx.inbox, project.id, {
            ...worktreeCards.keptDirty(batch, main, path, changed, ignored ?? []),
            ...sentUpBy(outcome),
          });
          return { kind: 'kept', reason: 'changes', paths: changed };
        }
        saved = outcome;
      }
    } catch (error) {
      if (!(error instanceof GitTrustError)) throw error;
      ctx.logger.warn({ batchId, path, err: error.message }, 'abandoned worktree kept');
      return { kind: 'untrusted' };
    }
    if (saved !== null) return removeSaved(ctx, batch, project, path, saved);
  }
  const ignored = await unseededIgnoredFiles(ctx.git, main, path, project.worktreeSeed);
  if (ignored === null) {
    raise(ctx.inbox, project.id, worktreeCards.keptIgnored(batch, main, path, null));
    return { kind: 'kept', reason: 'unreadable', paths: [] };
  }
  const loose = looseWork(ignored);
  if (loose.length > 0) {
    const outcome = await save([], ignored);
    if (outcome.kind === 'saved') return removeSaved(ctx, batch, project, path, outcome);
    raise(ctx.inbox, project.id, {
      ...worktreeCards.keptIgnored(batch, main, path, loose),
      ...sentUpBy(outcome),
    });
    return { kind: 'kept', reason: 'ignored', paths: loose };
  }
  return removeWorktreeAndSettle(ctx, batch, project, path);
}

/** Removes a worktree whose only-here files are saved, and tells the builder where they went. */
async function removeSaved(
  ctx: DeliveryContext,
  batch: BatchDto,
  project: ProjectDto,
  path: string,
  saved: Extract<Leftovers, { kind: 'saved' }>,
): Promise<Retirement> {
  const outcome = await removeWorktreeAndSettle(ctx, batch, project, path);
  announceSaved(ctx, project, path, saved);
  return outcome;
}

/** Removes the batch's worktree at `path` and settles what hung on it (the rest of `retireWorktree`). */
async function removeWorktreeAndSettle(
  ctx: DeliveryContext,
  batch: BatchDto,
  project: ProjectDto,
  path: string,
): Promise<Retirement> {
  const batchId = batch.id;
  const main = project.repoPath;
  let removed = true;
  try {
    await ctx.git.removeWorktree(main, path);
  } catch (error) {
    if (!(error instanceof WorktreeNotOursError)) throw error;
    // Something git doesn't list as 10db's: leave it, say so, and stop treating it as live.
    if (!removeIfEmptyDirectory(ctx.worktreeRoot, path)) {
      removed = false;
      raise(ctx.inbox, batch.projectId, worktreeCards.leftBehind(batch, path));
    }
  }
  await settleBranch(ctx, batchId, removed);
  // The tasks' starts on the merged base mean nothing once their worktree is gone; one git won't
  // delete is left for the startup sweep.
  for (const ws of listWorkstreams(ctx.state.db, { batchId }))
    await ctx.git.deleteKeptRef(main, startRef(ctx.worktreeRoot, ws.id)).catch((error: unknown) => {
      ctx.logger.warn(
        {
          batchId,
          workstreamId: ws.id,
          err: error instanceof Error ? error.message : String(error),
        },
        'task start not dropped',
      );
    });
  // So does the note of a merge whose conflict markers nobody resolved.
  await ctx.git.deleteKeptRef(main, mergeRef(ctx.worktreeRoot, batchId)).catch((error: unknown) => {
    ctx.logger.warn(
      { batchId, err: error instanceof Error ? error.message : String(error) },
      'base merge note not dropped',
    );
  });
  ctx.state.write((w) => {
    deleteAppSetting(w, worktreePinKey(batchId));
    deleteAppSetting(w, installedLockfileKey(batchId));
    clearWorktreePath(w, batchId);
  });
  // The base notices name the worktree too, so they go with it. A conflict that stood when the batch
  // shipped is still the pull request's, and the tasks keep saying so until it merges. The cards an
  // earlier build raised for them are closed as well.
  const conflicted = getBatch(ctx.state.db, batchId).notices.some(
    (n) => n.key === NOTICE_KEY.baseConflict,
  );
  if (conflicted && batch.state === BatchState.Shipped)
    showNotice(ctx.state, batchId, baseNotices.shippedConflict(batch));
  else hideNotices(ctx.state, batchId, [NOTICE_KEY.baseConflict]);
  hideNotices(ctx.state, batchId, [
    NOTICE_KEY.baseKept,
    NOTICE_KEY.baseUncommitted,
    NOTICE_KEY.baseRegenerate,
  ]);
  withdraw(ctx.state, ctx.inbox, project.id, [
    keptWorktreeKey.batchChanges(batchId),
    keptWorktreeKey.batchIgnored(batchId),
    baseConflictKey(batchId),
    baseKeptKey(batchId),
  ]);
  ctx.logger.info({ batchId, path, state: batch.state }, 'batch worktree removed');
  return { kind: 'retired' };
}

/** The file Finder writes into every folder it shows, which nobody needs kept. */
const FINDER_FILE = '.DS_Store';

/**
 * The git-ignored files of the 10db worktree of `main` at `path` that lie in no directory named in
 * the project's seed, which 10db copied in, other than Finder's: what its removal command deletes
 * besides wholly ignored directories. `looseWork` drops the build output among them. None when
 * nothing is at `path`, or when git doesn't list it as 10db's (removal then refuses it too). Null
 * when git lists it as 10db's but 10db won't read its git dir, which counts as holding files:
 * removal would still take them.
 */
export async function unseededIgnoredFiles(
  git: Pick<Git, 'worktreeIgnoredFiles'>,
  main: string,
  path: string,
  seed: readonly string[],
): Promise<string[] | null> {
  if (!existsAsEntry(path)) return [];
  try {
    const files = await git.worktreeIgnoredFiles(main, path);
    return files.filter((file) => {
      const parts = file.split('/');
      return parts.at(-1) !== FINDER_FILE && !parts.some((part) => seed.includes(part));
    });
  } catch (error) {
    if (!(error instanceof WorktreeNotOursError)) throw error;
    return error.unreadable ? null : [];
  }
}
