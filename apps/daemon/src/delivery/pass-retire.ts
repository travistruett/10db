import { PassCopyState, PassState, type PassId } from '@10db/contracts';
import { getBatch, getPass, getProject, passCopyFacts } from '@10db/db';
import type { PassApps } from '../preview';
import { deletePassApp, preservedPassAppTeardowns } from '../project-file';
import type { DeliveryContext } from './context';
import { runPinnedTeardown, teardownRef } from './copy-retire';
import { clearShipCheck } from './gate-fix';
import { writeCopy } from './pass-copy-write';
import { FINISHED, retireWorktree } from './worktree-cleanup';

// Retiring a pass's copy (spec §6.5), once the pass is `CLOSED`, `SETTLED` or `ABANDONED`: the copy's
// app stops, its pinned teardown runs in a scratch worktree of the commit it was pinned at, then the
// worktree goes and the copy is `gone`. The pass's branch and its pull request stay. Each step is safe to
// repeat, so a restart finds a copy left `retiring` and runs them again.

export interface PassRetireDeps {
  /** Stops the pass's app, and its sign-in with it once the copy is retiring. */
  readonly apps?: Pick<PassApps, 'stop'>;
  /**
   * Stops the pass's queued and running pictures, or waits for them, before the copy goes: a closing
   * pass's after pictures are taken in the copy. Absent where nothing takes pictures for a pass.
   */
  readonly stopCaptures?: (passId: PassId) => Promise<void>;
}

/** What retiring did: the copy is gone, or something keeps its worktree and a card says what. */
export type PassRetired = 'gone' | 'kept' | 'not_finished';

/**
 * Retires the pass's copy. Does nothing for a pass that is still open or closing (the batch is not in a
 * finished state, so no worktree may go), for a pass that never had a copy, or for a copy already gone.
 * A teardown that fails, or a worktree that holds something, keeps the copy `retiring`.
 */
export async function retirePassCopy(
  ctx: DeliveryContext,
  deps: PassRetireDeps,
  passId: PassId,
  signal: AbortSignal,
): Promise<PassRetired> {
  const db = ctx.state.db;
  const pass = getPass(db, passId);
  const facts = passCopyFacts(db, passId);
  if (facts.copyId === null || pass.copy.state === PassCopyState.Gone) return 'gone';
  if (pass.state === PassState.Open || pass.state === PassState.Closing) return 'not_finished';
  const batch = getBatch(db, pass.batchId);
  // A worktree still on the batch belongs to a batch that can still run: nothing is removed or marked gone.
  if (batch.worktreePath !== null && !FINISHED.includes(batch.state)) return 'not_finished';
  if (pass.copy.state !== PassCopyState.Retiring)
    ctx.state.write((w) => {
      writeCopy(w, passId, { state: PassCopyState.Retiring });
    });
  await deps.stopCaptures?.(passId);
  await deps.apps?.stop(passId);
  if (signal.aborted) return 'kept';
  const teardowns = preservedPassAppTeardowns(db, passId);
  if (teardowns.length === 0)
    teardowns.push({ sha: facts.teardownSha ?? pass.startSha, command: '' });
  for (const teardown of teardowns) {
    const tornDown = await runPinnedTeardown(
      ctx,
      batch,
      {
        teardownSha: teardown.sha,
        teardownCommand: teardown.command,
        copyId: facts.copyId,
        appPort: facts.appPort,
      },
      signal,
    );
    if (!tornDown) return 'kept';
  }
  // A copy that never reached `ready` holds nothing of the builder's: its worktree goes whatever it holds.
  const outcome = await retireWorktree(ctx, pass.batchId, !facts.everReady);
  // The pass is over whether or not its worktree stays: nothing reads its ship check again.
  ctx.state.write((w) => {
    clearShipCheck(w, pass.batchId);
  });
  if (outcome.kind === 'kept' || outcome.kind === 'untrusted') return 'kept';
  await finishPassRetirement(ctx, passId);
  return 'gone';
}

/** The worktree is gone: its teardown ref goes, and the copy is `gone`. Also the end of a Remove Worktree answer. */
export async function finishPassRetirement(ctx: DeliveryContext, passId: PassId): Promise<void> {
  const db = ctx.state.db;
  const pass = getPass(db, passId);
  await ctx.git
    .deleteKeptRef(getProject(db, pass.projectId).repoPath, teardownRef(pass.batchId))
    .catch((error: unknown) => {
      ctx.logger.warn(
        { passId, err: error instanceof Error ? error.message : String(error) },
        'copy teardown ref not dropped',
      );
    });
  ctx.state.write((w) => {
    writeCopy(w, passId, { state: PassCopyState.Gone });
    deletePassApp(w, passId);
    clearShipCheck(w, pass.batchId);
  });
}
