import { basename } from 'node:path';
import {
  BatchState,
  CiStopped,
  InvalidError,
  type BatchId,
  type StepPlanDto,
  type TaskId,
} from '@10db/contracts';
import {
  deleteCuttingBatch,
  getBatch,
  getProject,
  getTask,
  isLocalCopy,
  patchBatch,
  patchLocalCopy,
  transitionBatch,
} from '@10db/db';
import { existsAsEntry, WORKTREE_LOCK_PREFIX } from '../git';
import { githubRepoOf } from '../github';
import { batchBranchName } from './branch-name';
import { forTasks, startCards, worktreeCards, type CardText } from './cards';
import { carryCiLogs, stagedCiLogsDir } from './ci-fix-logs';
import { stopCiFixing } from './ci-stop';
import { ghCall, networkCall, raiseIn, showNotice, type DeliveryContext } from './context';
import { teardownRef } from './copy-refs';
import { unmergedDependencies } from './deps';
import { noticeUnbuilt, recordInstall } from './installed-lockfile';
import { landingWarnings, missingLandingBranch, type SameStart } from './landing';
import { seedNotices } from './notices';
import { forgetStartSiblings } from './start-siblings';
import { resolveStartCards } from './stale-cards';
import { raiseInstallHostCards } from './worktree-dependencies';
import { madeWorktreeRoot } from './worktree-path';
import { seedAndInstall } from './worktree-prepare';

/** What a start hands its background job: the plans resolved in the request, by task. */
export type Plans = ReadonlyMap<TaskId, StepPlanDto>;

/** The tasks a cut is for, which is all a cut reads of their plans: a repeated cut has no plans to hand. */
export type CutTasks = ReadonlyMap<TaskId, unknown>;

/** The lock reason on a batch's worktree: the marker the startup sweep looks for. */
export const worktreeLockReason = (id: BatchId): string => `${WORKTREE_LOCK_PREFIX}${id}`;

/**
 * Cutting a worktree (worktree mode spec §5): the checks in order, then the branch and a locked
 * worktree on it, then the seed of ignored directories, then the install that brings the seed in line
 * with the worktree's lockfile, then OPEN. A refusal removes what this cut made, deletes the CUTTING row
 * with its workstreams cancelled, and raises a card naming the tasks. A shutdown leaves the row for
 * startup recovery, which cuts the same row again (`recoverBatches`). The main checkout's branch, index and files are never read or written here.
 */
export async function cutWorktree(
  ctx: DeliveryContext,
  batchId: BatchId,
  plans: CutTasks,
  signal: AbortSignal,
  sameStart?: SameStart,
): Promise<void> {
  const db = ctx.state.db;
  const batch = getBatch(db, batchId);
  const project = getProject(db, batch.projectId);
  const main = project.repoPath;
  const path = batch.worktreePath;
  if (path === null) throw new InvalidError(`Batch "${batch.title}" has no worktree path`);
  // A CI fix batch is cut on the pull request's own branch, at the head CI failed on.
  const fix =
    batch.ciFixOf !== null && batch.ciFixHead !== null && batch.branch !== null
      ? { branch: batch.branch, head: batch.ciFixHead }
      : null;
  if (batch.ciFixOf !== null && fix === null)
    throw new InvalidError(`Fix batch "${batch.title}" has no branch or failing head to cut on`);
  const branch = fix?.branch ?? batchBranchName(batch.title, batch.id);
  const local = isLocalCopy(db, batchId);
  const made: { worktree: boolean; branch: boolean; teardownRef: boolean; base: string | null } = {
    worktree: false,
    branch: false,
    teardownRef: false,
    base: null,
  };
  const log = (error: unknown): void => {
    ctx.logger.warn(
      { err: error instanceof Error ? error.message : String(error), batchId, path },
      'could not undo a refused worktree cut',
    );
  };
  // An object, so the catch-all reads what the steps set, not a narrowed `false`.
  const progress = { refused: false, opened: false };
  const refuse = async (card: CardText): Promise<void> => {
    progress.refused = true;
    if (made.worktree) await ctx.git.removeWorktree(main, path).catch(log);
    if (made.teardownRef) await ctx.git.deleteKeptRef(main, teardownRef(batchId)).catch(log);
    if (made.branch && made.base)
      await ctx.git.deleteBranchIfAt(main, branch, made.base).catch(log);
    ctx.state.write((w) => {
      deleteCuttingBatch(w, batchId, card.title);
      forgetStartSiblings(w, batchId);
      // The row was the guard against making the same fix again, so the root stops fixing.
      if (batch.ciFixOf !== null) stopCiFixing(w, batch.ciFixOf, CiStopped.NoCut, card.title);
      // In the same write, so a cancelled start always leaves its card. A CI fix batch's start
      // can't be repeated: the pull request's CI-stop card has the Retry.
      const request = batch.ciFixOf === null ? { title: batch.title } : null;
      raiseIn(w, project.id, forTasks(card, plans.keys(), request));
    });
  };
  // A function, so the checks after an await are not narrowed away by the one before it.
  const stopped = (): boolean => signal.aborted;
  if (stopped()) return;
  try {
    /** The pull-request-only checks; the repository gh is told about, or null when the cut stops here. */
    const pullRequestChecks = async (): Promise<{ repo: string } | null> => {
      if ((await ctx.git.remoteUrl(main, 'origin')) === null) {
        await refuse(startCards.noOrigin(project));
        return null;
      }
      // The repository gh is told about comes from origin's pinned push URL; one added or changed
      // since the pin is refused with a card that offers it for trust.
      const repo = githubRepoOf(await ctx.git.pinnedPushUrl(main));
      if (repo === null) {
        await refuse(startCards.repoUnknown(project));
        return null;
      }
      try {
        const missing = await missingLandingBranch(ctx, project, batch, signal);
        if (missing) {
          await refuse(missing);
          return null;
        }
        await ctx.git.fetch(main, batch.baseBranch, networkCall(ctx, signal));
      } catch (error) {
        if (!stopped()) await refuse(startCards.fetchFailed(batch.baseBranch, error));
        return null;
      }
      // Not a refusal: a notice on the batch's tasks names a landing branch that is behind the base
      // or that nothing else uses.
      for (const notice of await landingWarnings(
        ctx,
        project,
        batch,
        plans.keys(),
        signal,
        sameStart,
      )) {
        if (stopped()) break;
        try {
          showNotice(ctx.state, batchId, notice);
        } catch (error) {
          ctx.logger.warn({ batchId, err: error }, 'landing notice not written');
        }
      }
      const call = ghCall(ctx, signal);
      try {
        await ctx.gh.authStatus(call);
      } catch (error) {
        if (!stopped()) await refuse(startCards.ghUnavailable(error));
        return null;
      }
      const tasks = [...plans.keys()].map((id) => getTask(db, id));
      const unmerged = await unmergedDependencies({
        db,
        gh: ctx.gh,
        call,
        tasks,
        inBatch: new Set(plans.keys()),
        batchId,
      });
      if (stopped()) return null;
      if (unmerged.length > 0) {
        await refuse(startCards.unmergedDependencies(unmerged));
        return null;
      }
      return { repo };
    };
    // A local copy is cut from the local base branch: it has no origin, fetch or gh to check, and no repository.
    let repo: string | null = null;
    if (!local) {
      const checked = await pullRequestChecks();
      if (checked === null) return;
      repo = checked.repo;
    }
    const base = local
      ? `refs/heads/${batch.baseBranch}`
      : `refs/remotes/origin/${batch.baseBranch}`;
    const filters = await ctx.git.filtersIn(main, base);
    if (filters.length > 0) {
      await refuse(startCards.usesFilters(project, filters));
      return;
    }
    if (existsAsEntry(path)) {
      await refuse(worktreeCards.pathExists(batch, path));
      return;
    }
    if (stopped()) return;
    if (fix) {
      // The pull request's branch as origin has it, then the local branch fast-forwarded to the head
      // CI failed on. Nothing here is ever reset or forced, and a refusal leaves the branch as it was.
      try {
        await ctx.git.fetch(main, fix.branch, networkCall(ctx, signal));
      } catch (error) {
        if (!stopped()) await refuse(startCards.fetchFailed(fix.branch, error));
        return;
      }
      try {
        if (!(await ctx.git.hasCommit(main, fix.head)))
          throw new InvalidError(
            `origin's ${fix.branch} does not have commit ${fix.head}; the branch was rewritten`,
          );
        await ctx.git.fastForwardBranch(main, fix.branch, fix.head);
      } catch (error) {
        if (!stopped()) await refuse(startCards.notStarted(error));
        return;
      }
      if (stopped()) return;
    }
    let baseSha: string;
    try {
      baseSha = await ctx.git.addWorktree({
        repo: main,
        path,
        branch,
        // The fix batch's branch exists: the batch it fixes made it, or the fast-forward above did.
        startPoint: fix ? null : base,
        lockReason: worktreeLockReason(batchId),
      });
    } catch (error) {
      // addWorktree leaves nothing behind when it throws.
      if (!stopped()) await refuse(startCards.notStarted(error));
      return;
    }
    made.worktree = true;
    // Never a fix batch's: its branch is the pull request's and outlives a refused cut.
    made.branch = fix === null;
    made.base = baseSha;
    if (local) {
      // Keeps the commit the copy's databases are made by reachable until the copy is retired; a
      // cut made again overwrites it.
      try {
        await ctx.git.keepRef(main, teardownRef(batchId), baseSha);
        made.teardownRef = true;
      } catch (error) {
        if (!stopped()) await refuse(startCards.notStarted(error));
        return;
      }
    }
    if (fix) {
      // The fix's failing logs go in the copy before the session can start. Without them the brief's
      // excerpt still stands, so a copy that can't take them is not a refusal.
      try {
        carryCiLogs(stagedCiLogsDir(madeWorktreeRoot(ctx.worktreeRoot), batchId), path);
      } catch (error) {
        ctx.logger.warn(
          { batchId, err: error instanceof Error ? error.message : String(error) },
          'could not put the failing CI logs in the fix batch worktree',
        );
      }
    }
    const prepared = await seedAndInstall(ctx, {
      owner: { kind: 'batch', id: batchId },
      project,
      main,
      path,
      signal,
    });
    if ('failed' in prepared) {
      if (!stopped()) await refuse(worktreeCards.seedFailed(batch, prepared.error));
      return;
    }
    const { seeded: seed, installMakes, dirs, installed } = prepared;
    await recordInstall(ctx, batchId, path, installed);
    switch (installed.kind) {
      case 'aborted':
        return;
      case 'failed':
        await refuse(worktreeCards.installFailed(batch, installed));
        await raiseInstallHostCards(ctx, project.id, installed);
        return;
      case 'installed':
        ctx.logger.info(
          { batchId, path, logPath: installed.logPath, durationMs: installed.durationMs },
          'worktree dependencies installed',
        );
        break;
      case 'skipped':
        break;
    }
    if (stopped()) return;
    if (!seed) {
      // The install makes every `node_modules` (a workspace's nested ones too), and nothing else.
      const unmade = dirs.filter(
        (dir) => installed.kind !== 'installed' || basename(dir) !== 'node_modules',
      );
      if (unmade.length > 0) {
        try {
          showNotice(ctx.state, batchId, seedNotices.skipped(unmade));
        } catch (error) {
          ctx.logger.warn({ batchId, err: error }, 'seed notice not written');
        }
      }
    }
    // The install ran no install script, and no seed carried built output: a package the project
    // allows to build (a native addon, a generated client) is installed but not built. An install
    // that started over has told the builder already, recordInstall above.
    if (installed.kind === 'installed' && !installed.startedOver && (!seed || installMakes))
      noticeUnbuilt(ctx, batchId, path, seed ? 'made_by_install' : 'seed_skipped');
    ctx.state.write((w) => {
      patchBatch(w, batchId, { branch, baseSha, ...(repo === null ? {} : { repo }) });
      if (local) patchLocalCopy(w, batchId, { teardownSha: baseSha });
      transitionBatch(w, batchId, { to: BatchState.Open, reason: 'worktree cut' });
      forgetStartSiblings(w, batchId);
    });
    progress.opened = true;
    ctx.logger.info(
      { batchId, projectId: project.id, branch, baseSha, repo, path },
      'batch worktree cut',
    );
    resolveStartCards(db, ctx.inbox, project.id, plans.keys());
    ctx.onWorkQueued();
  } catch (error) {
    // An OPEN batch keeps its worktree, and a refusal that threw doesn't run twice: the job's log
    // records either error.
    if (progress.refused || progress.opened) throw error;
    if (!stopped()) await refuse(startCards.notStarted(error));
  }
}
