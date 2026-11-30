import {
  FolderAsker,
  FolderHolderKind,
  ConflictError,
  InvalidError,
  mintId,
  PassCopyState,
  type BatchDto,
  type PassDto,
  type TaskId,
} from '@10db/contracts';
import {
  getTaskKeptWork,
  insertPass,
  insertWholeProjectTask,
  linkChatToTask,
  listPassDirt,
  markTasksMadeByPass,
  storeHandedTo,
} from '@10db/db';
import {
  checkPassOpen,
  passBranchName,
  passDirtRef,
  returnBranchProblem,
  startPassTasks,
  stackOn,
  stackTarget,
  writePageTasks,
  type DeliveryContext,
  type PassOpened,
  type PassOpenDeps,
  type PassOpenInput,
  type PassPageWait,
} from '../src/delivery';
import { jobKey, JobQueue } from '../src/delivery';
import { githubRepoOf } from '../src/github';
import { holderWords, type FolderBlocker } from '../src/folder-hold';

// A pass opened the way passes were before copies: on Your folder, its branch at HEAD, no copy. Tests of
// what a pass does once it is open (its turns, close, abandon, settle) still stand on it until they move
// to a copy; a pass's own open is `openPass`, which cuts one.

const folderInUse = (blockers: readonly FolderBlocker[]): string =>
  `Your folder is in use by ${blockers.map((b) => holderWords(b.holder)).join(' and ')}; a pass opens once it has finished`;

/**
 * Opens a pass on Your folder, in the project's delivery queue and under the checkout's repo lock:
 * the pass's branch at HEAD with no file written, the folder's dirt recorded with its content, the
 * pass and its batch on any delivery, each task's run on the implement step alone, and each task's
 * pages claimed through `acquireClaims`, as the scheduler claims them. A page another task holds makes
 * that task wait with the holder named. What the database already refuses is refused before anything
 * is queued; a start that slips in while git works, or a HEAD on a branch that can't be returned to,
 * is refused by the write, and the branch is taken back. Every refusal rejects; once the pass is
 * written it resolves, after each task's saved work has been put back, still in the job.
 */
export async function openPassInFolder(
  ctx: DeliveryContext,
  input: PassOpenInput,
  deps: PassOpenDeps,
): Promise<PassOpened> {
  const db = ctx.state.db;
  const { project, pageCap, tasks, newPages } = checkPassOpen(db, input);
  const whole = input.wholeProject;
  // The chat that asks to open is stopped before the open, so its own turn and wait are not in the way.
  const inUse = ctx.folderHold
    .blockers(project.id, { kind: FolderAsker.GitWork })
    .filter((b) => b.holder.chatId !== whole?.chatId)
    .filter((b) => input.wait === undefined || b.holder.kind !== FolderHolderKind.ChatTurn);
  if (inUse.length > 0) throw new ConflictError(folderInUse(inUse));
  const id = mintId('Pass');
  const branch = passBranchName(input.name, id);
  const dirtRef = passDirtRef(id);
  return new Promise<PassOpened>((resolve, reject) => {
    ctx.jobs.run(
      jobKey({ projectId: project.id, worktreePath: null }, JobQueue.Cut),
      async (jobSignal) => {
        // 10db never moves Your folder's branch under a chat's turn: the open's git calls hold the folder.
        const what = 'opening a pass in Your folder';
        let token: symbol;
        if (input.wait) {
          try {
            token = await ctx.folderHold.reserveGitWhenFree(project.id, what, {
              signal: AbortSignal.any([jobSignal, input.wait.signal]),
              lanesWait: { passName: input.name },
            });
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)));
            return;
          }
        } else {
          const reserved = ctx.folderHold.reserveGit(project.id, what);
          if (!reserved.reserved) {
            reject(new ConflictError(folderInUse(reserved.blockers)));
            return;
          }
          token = reserved.token;
        }
        let opened: PassOpened;
        try {
          opened = await ctx.git.operation(() => open());
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
          return;
        } finally {
          ctx.folderHold.releaseGit(token);
        }
        for (const task of tasks) if (getTaskKeptWork(db, task.id) !== null) await putBack(task.id);
        resolve(opened);
      },
    );
  });

  async function open(): Promise<PassOpened> {
    // As a cut reads it: origin's pinned push URL, never gh reading the checkout's remotes.
    const origin = await ctx.git.remoteUrl(project.repoPath, 'origin');
    const repo =
      origin === null ? null : githubRepoOf(await ctx.git.pinnedPushUrl(project.repoPath));
    const start = await ctx.git.openPassBranch({
      repo: project.repoPath,
      branch,
      dirtRef,
      message: `10db: the folder's dirt when pass ${id} opened`,
    });
    // A read git cannot answer stacks the pass on nothing, rather than leave its branch unwritten.
    const below = (await stackTarget(ctx, project.id).catch(() => null))?.target ?? null;
    let written: { pass: PassDto; batch: BatchDto; waiting: PassPageWait[] };
    try {
      written = ctx.state.write((w) => {
        const stray = returnBranchProblem(w.tx, project, start.returnBranch);
        if (stray !== null) throw new ConflictError(stray);
        const made = whole
          ? [
              insertWholeProjectTask(w, project.id, {
                title: whole.title,
                brief: whole.brief,
                ...(whole.acceptanceCriteria === undefined
                  ? {}
                  : { acceptanceCriteria: whole.acceptanceCriteria }),
              }),
            ]
          : writePageTasks(w, project, newPages);
        const pageTasks = [...tasks, ...made];
        const inserted = insertPass(w, {
          id,
          projectId: project.id,
          name: input.name,
          pageCap,
          returnBranch: start.returnBranch,
          startSha: start.startSha,
          copyId: null,
          copyState: PassCopyState.Gone,
          teardownCommand: null,
          teardownSha: null,
          branch,
          baseBranch: project.baseBranch,
          repo,
          taskIds: pageTasks.map((t) => t.id),
          dirt: start.dirt,
        });
        markTasksMadeByPass(
          w,
          id,
          made.map((t) => t.id),
        );
        if (whole) {
          const [task] = made;
          if (task === undefined) throw new InvalidError('A pass of one has no task');
          linkChatToTask(w, whole.chatId, { taskId: task.id, passId: id });
          storeHandedTo(
            w,
            whole.chatId,
            { kind: 'handed_to', taskId: task.id, title: whole.title, place: 'here' },
            false,
          );
        }
        stackOn(w, id, below);
        const leaseExpiresAt = new Date(ctx.clock.now().getTime() + deps.leaseMs).toISOString();
        const waiting = startPassTasks(
          w,
          project,
          id,
          inserted.batch.id,
          pageTasks,
          leaseExpiresAt,
        );
        return { ...inserted, waiting };
      });
    } catch (error) {
      const undone = await ctx.git
        .undoPassBranch({
          repo: project.repoPath,
          branch,
          returnBranch: start.returnBranch,
          startSha: start.startSha,
          dirtRef,
        })
        .catch(() => false);
      ctx.logger.warn(
        {
          projectId: project.id,
          branch,
          undone,
          err: error instanceof Error ? error.message : String(error),
        },
        'pass not opened',
      );
      throw error;
    }
    const aheadOfBase = await countAhead(start.startSha);
    ctx.logger.info(
      { projectId: project.id, passId: id, branch, startSha: start.startSha, aheadOfBase },
      'pass opened',
    );
    return {
      pass: written.pass,
      batch: written.batch,
      dirt: listPassDirt(db, id),
      aheadOfBase,
      waiting: written.waiting,
    };
  }

  /** Puts the task's saved work back; the pass is open either way, so a failure is logged, not thrown. */
  async function putBack(taskId: TaskId): Promise<void> {
    try {
      const done = await deps.putBack({ repo: project.repoPath, taskId });
      ctx.logger.info(
        { projectId: project.id, passId: id, taskId, applied: done.applied, left: done.left },
        'saved work put back',
      );
    } catch (error) {
      ctx.logger.warn(
        {
          projectId: project.id,
          passId: id,
          taskId,
          err: error instanceof Error ? error.message : String(error),
        },
        'saved work not put back',
      );
    }
  }

  /** The commits `startSha` has that origin's base lacks; null with none to compare, or when git can't say. */
  async function countAhead(startSha: string): Promise<number | null> {
    try {
      const base = await ctx.git.trackingTip(project.repoPath, project.baseBranch);
      if (base === null) return null;
      return (await ctx.git.commitsSince(project.repoPath, base, startSha)).length;
    } catch (error) {
      // The pass is written: a count that fails says nothing, and the pass stays open.
      ctx.logger.warn(
        {
          projectId: project.id,
          passId: id,
          err: error instanceof Error ? error.message : String(error),
        },
        'commits ahead of the base not counted',
      );
      return null;
    }
  }
}
