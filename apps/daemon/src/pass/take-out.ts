import {
  ConflictError,
  isTerminal,
  PassState,
  SharedChoiceKind,
  TakeOutStep,
  TaskStatus,
  WorkstreamState,
  type PassId,
  type SharedChoice,
  type TakeOutResultDto,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  advanceTakeOut,
  clearLease,
  deleteSignOffWait,
  deleteTakeOut,
  findTakeOut,
  getPass,
  getProject,
  getTask,
  getTaskKeptWork,
  getWorkstreamRow,
  insertSystemNotice,
  insertTakeOut,
  lastTakeOut,
  leavePass,
  madeByPass,
  openHolds,
  passHoldingTask,
  releaseClaims,
  retireTaskUnconditionally,
  setTaskKeptWork,
  setTaskStatus,
  settleTurnsLeaving,
  transitionWorkstream,
  type PassTakeOutRow,
  type TaskKeptWork,
  type WriteContext,
} from '@10db/db';
import { jobKey, JobQueue, passCheckout, refuseBeforeReady, wentBackRef } from '../delivery';
import { foldHandEdits } from './hand-edits';
import { keepOrLetGo, letGoHold } from './shared-chain';
import { dropShared } from './shared-drop';
import { PassFolderOffBranchError } from '../git';
import {
  keepTurnWork,
  keptRef,
  keptWorkFacts,
  pageMatcher,
  passBranch,
  passKeptRef,
  passTaskPlace,
  type KeptWork,
  type PassTaskPlace,
  type PassWorkDeps,
} from './kept-work';

// Workbench spec §5.4: taking a task out of its pass, step by recorded step, so a restart goes on from
// the step its `pass_take_outs` row reached. Its work is kept with the task, or deleted inside an
// Abandon, its page's files go back to what they were without it, and it returns to the Board.

/** What a take-out is part of: the builder's ask alone, or an Abandon or a close, which must finish. */
export const TakeOutWithin = { Alone: 'alone', Abandon: 'abandon', Close: 'close' } as const;
export type TakeOutWithin = (typeof TakeOutWithin)[keyof typeof TakeOutWithin];

/** Ends a pass lane's session, if any, keeping its last work; the runner's, injected. */
export type StopPassLane = (id: WorkstreamId) => Promise<void>;

/** Tells Your folder's watcher which files 10db just wrote there, so they raise no card. */
type DaemonWrote = (repo: string, paths: readonly string[]) => Promise<void>;

/** What a take-out needs: the pass's work in the folder, the runner's stop, the watcher's ear. */
export type TakeOutDeps = PassWorkDeps & {
  readonly stopLane: StopPassLane;
  readonly wrote: DaemonWrote;
};

export interface TakeOutInput {
  readonly taskId: TaskId;
  readonly within: TakeOutWithin;
  /** What becomes of each shared change of the page that has not landed; Keep by default. */
  readonly shared?: readonly SharedChoice[];
  /**
   * The page's Discard: its changes are deleted as an Abandon deletes them. Recorded on the take-out's
   * row, so a restart deletes too.
   */
  readonly discard?: boolean;
}

/** How many times steps 1 to 3 run before the files that keep changing decide. */
const CHECK_TRIES = 3;

const count = (n: number): string => `${String(n)} file${n === 1 ? '' : 's'}`;
const listed = (paths: readonly string[]): string => paths.map((p) => `- ${p}`).join('\n');

/**
 * Ends the task's run for leaving a pass: cancelled with its claims and lease let go, no turn left for a
 * later run to finish, and no sign-off waiting for it.
 */
function endPageRun(ctx: WriteContext, taskId: TaskId, passName: string): void {
  const run = getTask(ctx.tx, taskId).workstreamId;
  if (run !== null) {
    if (!isTerminal(getWorkstreamRow(ctx.tx, run).state))
      transitionWorkstream(ctx, run, {
        to: WorkstreamState.Cancelled,
        fence: null,
        patch: { currentSessionId: null },
        reason: `taken out of pass "${passName}"`,
      });
    releaseClaims(ctx, run);
    clearLease(ctx, run);
  }
  settleTurnsLeaving(ctx, taskId);
  deleteSignOffWait(ctx, taskId);
}

/**
 * A page leaves a pass whose copy never reached `ready`, in the caller's write: nothing was done in the
 * copy, so there is nothing to take out and nothing to delete. Its run is cancelled and the saved work it
 * joined with stays recorded on the task and at its refs, for a later pass. A task the pass made for its
 * page is retired; any other goes back to the Board open.
 */
export function leaveUnstartedPass(
  ctx: WriteContext,
  input: { readonly taskId: TaskId; readonly passId: PassId },
): void {
  const task = getTask(ctx.tx, input.taskId);
  const pass = getPass(ctx.tx, input.passId);
  endPageRun(ctx, input.taskId, pass.name);
  leavePass(ctx, input.taskId);
  if (madeByPass(ctx.tx, input.passId, input.taskId)) retireTaskUnconditionally(ctx, input.taskId);
  else if (task.status !== TaskStatus.Open) setTaskStatus(ctx, input.taskId, TaskStatus.Open);
  insertSystemNotice(
    ctx,
    input.taskId,
    `Left ${pass.name}, which was discarded before its copy was ready; nothing of the page was lost.`,
  );
}

/**
 * Step 5 of a take-out, in the caller's write: the task's run is cancelled from whatever state it is
 * in (a queued one would start an ordinary session in the folder the moment the pass let go of it),
 * its claims released, every turn of it ended and settled with nothing Ready, the task leaves the
 * pass for the Board, open, with its kept work recorded, and the thread says so. Inside an Abandon a
 * task the pass made for its page is retired instead, so it leaves the Board too.
 */
export function leavePassForBoard(
  ctx: WriteContext,
  input: {
    readonly taskId: TaskId;
    readonly passId: PassId;
    readonly kept: TaskKeptWork | null;
    /** How many files the kept work holds. */
    readonly files: number;
    /** The pass is being abandoned, or the page discarded, and the page's changes were deleted. */
    readonly abandoned?: boolean;
    /** The builder discarded the page alone, the pass going on. */
    readonly discarded?: boolean;
  },
): void {
  const task = getTask(ctx.tx, input.taskId);
  const pass = getPass(ctx.tx, input.passId);
  endPageRun(ctx, input.taskId, pass.name);
  if (input.abandoned === true) {
    leaveAbandonedPass(ctx, input);
    advanceTakeOut(ctx, input, { step: TakeOutStep.Done, discarded: true });
    return;
  }
  leavePass(ctx, input.taskId);
  setTaskKeptWork(ctx, input.taskId, input.kept);
  if (task.status !== TaskStatus.Open) setTaskStatus(ctx, input.taskId, TaskStatus.Open);
  advanceTakeOut(ctx, input, { step: TakeOutStep.Done });
  insertSystemNotice(
    ctx,
    input.taskId,
    input.kept === null
      ? `Taken out of the pass "${pass.name}"; it had no work to keep.`
      : `Taken out of the pass "${pass.name}": its work is kept with the task (${count(input.files)}).`,
  );
}

/**
 * Deletes a task's work as an Abandon does, before the write that forgets it: the pass's kept ref for
 * its page, then any saved work it carried in. One already gone is no error, so a rerun deletes
 * nothing more.
 */
export async function deleteAbandonedWork(
  deps: PassWorkDeps,
  input: { readonly repo: string; readonly taskId: TaskId; readonly passId: PassId },
): Promise<void> {
  await deps.git.deleteKeptRef(input.repo, passKeptRef(input.passId, input.taskId));
  await deps.git.deleteKeptRef(input.repo, keptRef(input.taskId));
  await deps.git.deleteKeptRef(input.repo, wentBackRef(input.taskId));
}

/**
 * A task leaves an abandoned pass, or its page is discarded from an open one, in the caller's write,
 * once `deleteAbandonedWork` has run: it keeps no work; a task the pass made for its page is retired,
 * so it leaves the Board, and any other goes back to the Board open, its thread saying its changes
 * were deleted.
 */
export function leaveAbandonedPass(
  ctx: WriteContext,
  input: {
    readonly taskId: TaskId;
    readonly passId: PassId;
    /** The builder discarded the page alone, the pass going on. */
    readonly discarded?: boolean;
  },
): void {
  const task = getTask(ctx.tx, input.taskId);
  const pass = getPass(ctx.tx, input.passId);
  leavePass(ctx, input.taskId);
  setTaskKeptWork(ctx, input.taskId, null);
  if (madeByPass(ctx.tx, input.passId, input.taskId)) retireTaskUnconditionally(ctx, input.taskId);
  else if (task.status !== TaskStatus.Open) setTaskStatus(ctx, input.taskId, TaskStatus.Open);
  insertSystemNotice(
    ctx,
    input.taskId,
    input.discarded === true
      ? `Discarded from ${pass.name}; its changes were deleted.`
      : `Abandoned with ${pass.name}; its changes were deleted.`,
  );
}

/** The page files whose content on disk is not what `kept` holds: something wrote after the keep. */
async function changedSinceKept(
  deps: PassWorkDeps,
  place: PassTaskPlace,
  kept: {
    readonly keptSha: string | null;
    readonly keptBaseSha: string;
    readonly pageFiles: readonly { path: string }[];
  },
): Promise<string[]> {
  const { git } = deps;
  const mine = pageMatcher(deps.state.db, place.project, place.task, place.pass.id);
  const listed = [
    ...new Set([
      ...kept.pageFiles.map((f) => f.path),
      ...(await git.changedPaths(place.repo)).filter(mine),
    ]),
  ].sort();
  // A secret file is never kept, so it is never hashed against the keep either.
  const secret = new Set(await git.secretPaths(place.repo, listed));
  const paths = listed.filter((path) => !secret.has(path));
  const commit = kept.keptSha ?? kept.keptBaseSha;
  const changed: string[] = [];
  for (const { path, blob } of await git.hashOnDisk(place.repo, paths))
    if ((await git.blobAt(place.repo, commit, path)) !== blob) changed.push(path);
  return changed;
}

/** The task's take-out that has not finished, from a run a restart cut short, or undefined. */
function unfinishedTakeOut(deps: PassWorkDeps, taskId: TaskId): PassTakeOutRow | undefined {
  const row = lastTakeOut(deps.state.db, taskId);
  return row && row.step < TakeOutStep.Done ? row : undefined;
}

/**
 * The take-out's steps (spec §5.4), for a caller already holding the project's delivery key: a close
 * or an Abandon. Goes on from the step the task's unfinished take-out reached, else writes one.
 * 0 stops the lane; 1 folds hand edits; 2 makes a last kept commit; 3 checks the page's files on disk
 * hash as it holds them, running 1 to 3 again up to three times: a take-out asked for alone then stops
 * (the task stays in the pass, the thread names the files), one inside an Abandon or a close leaves
 * those files as they are and goes on; 4 puts each page file back as the pass's branch has it where
 * something landed on it during the pass, else as it was before the pass, hashing each again just
 * before (one changed since is left and named), then drops each shared change chosen Drop, newest
 * first (inside an Abandon or a close without its refusals, never without the hash before each
 * write; a refused one stays on the chain and the thread says why); 5 leaves the pass for the Board,
 * its work at its kept ref, or, inside an Abandon, with its changes deleted. While Your folder is off the pass's branch nothing of the page can be
 * kept and none of its files is written: a take-out asked for alone fails, and one inside an Abandon
 * or a close keeps the last kept commit, writes no file and goes on to step 5.
 */
export async function takeOutSteps(
  deps: TakeOutDeps,
  input: TakeOutInput,
): Promise<TakeOutResultDto> {
  const db = deps.state.db;
  const task = getTask(db, input.taskId);
  const workstreamId = task.workstreamId;
  if (workstreamId === null) throw new ConflictError(`${task.title} has no run to take out`);
  // A finished take-out of the task from this pass, which a fresh one replaces: one asked for alone
  // that stops puts it back, so the put-back of a page added back again still reads it.
  let replaced: PassTakeOutRow | null = null;
  let row =
    unfinishedTakeOut(deps, task.id) ??
    deps.state.write((ctx) => {
      const pass = passHoldingTask(ctx.tx, getTask(ctx.tx, task.id));
      if (!pass) throw new ConflictError(`${task.title} is in no open pass`);
      // The builder's own ask is taken only while the pass is open; an Abandon or a close takes its own.
      if (input.within === TakeOutWithin.Alone && pass.state !== PassState.Open)
        throw new ConflictError(
          `Pass "${pass.name}" is ${pass.state.toLowerCase()}: a page is taken out only while it is open`,
        );
      if (input.within === TakeOutWithin.Alone) refuseBeforeReady(ctx.tx, pass);
      // A committed page stays: its commit is on the pass's branch and ships in its pull request.
      if (
        input.discard === true &&
        getWorkstreamRow(ctx.tx, workstreamId).state === WorkstreamState.Done
      )
        throw new ConflictError(`${task.title} is committed, so it stays in the pass`);
      replaced = findTakeOut(ctx.tx, { taskId: task.id, passId: pass.id }) ?? null;
      return insertTakeOut(ctx, {
        taskId: task.id,
        passId: pass.id,
        drops: (input.shared ?? [])
          .filter((c) => c.choice === SharedChoiceKind.Drop)
          .map((c) => c.seq),
        // An Abandon's own take-out is recorded as a discard, so a restart deletes; an unfinished row
        // of the builder's keeping take-out that an Abandon goes on from stays a keep.
        discarded: input.discard === true || input.within === TakeOutWithin.Abandon,
      });
    });
  const key = { taskId: task.id, passId: row.passId };
  // A Discard that finds an earlier take-out unfinished goes on from its row, deleting as asked.
  if (input.discard === true && !row.discarded)
    row = deps.state.write((ctx) => advanceTakeOut(ctx, key, { step: row.step, discarded: true }));
  const pass = getPass(db, row.passId);
  const advance = (patch: Parameters<typeof advanceTakeOut>[2]): PassTakeOutRow =>
    deps.state.write((ctx) => advanceTakeOut(ctx, key, patch));
  const { git } = deps;

  let stillChanging: string[] = row.step >= TakeOutStep.Checked ? [...row.left] : [];
  try {
    if (row.step < TakeOutStep.Stopped) {
      await deps.stopLane(workstreamId);
      row = advance({ step: TakeOutStep.Stopped });
    }
    if (row.step < TakeOutStep.Checked) {
      const place = passTaskPlace(db, task.id);
      for (let tries = row.tries; ;) {
        let kept: KeptWork;
        try {
          await foldHandEdits(deps, { workstreamId });
          if (row.step < TakeOutStep.HandEditsFolded)
            row = advance({ step: TakeOutStep.HandEditsFolded });
          kept = await keepTurnWork(deps, { workstreamId, turnId: null });
        } catch (error) {
          if (!(error instanceof PassFolderOffBranchError) || input.within === TakeOutWithin.Alone)
            throw error;
          // An Abandon or a close must finish, and nothing of the page can be kept while Your
          // folder is off the pass's branch: the last kept commit stands, and step 4 writes nothing.
          const last = await keptWorkFacts(deps, task.id);
          row = advance({
            step: TakeOutStep.Checked,
            keptSha: last.keptSha,
            keptBaseSha: last.keptBaseSha,
          });
          break;
        }
        tries += 1;
        row = advance({
          step: TakeOutStep.Kept,
          tries,
          keptSha: kept.keptSha,
          keptBaseSha: kept.keptBaseSha,
        });
        stillChanging = await changedSinceKept(deps, place, kept);
        if (stillChanging.length === 0) {
          row = advance({ step: TakeOutStep.Checked });
          break;
        }
        if (tries < CHECK_TRIES) continue;
        if (input.within === TakeOutWithin.Alone) {
          const changing = stillChanging;
          deps.state.write((ctx) => {
            deleteTakeOut(ctx, key, replaced);
            insertSystemNotice(
              ctx,
              task.id,
              `The page's files kept changing while it was being taken out, so it stays in the pass:\n${listed(changing)}`,
            );
          });
          return {
            taskId: task.id,
            passId: pass.id,
            tookOut: false,
            keptSha: kept.keptSha,
            stillChanging: changing,
            left: [],
          };
        }
        row = advance({ step: TakeOutStep.Checked, left: stillChanging });
        break;
      }
    }
  } catch (error) {
    // A take-out the builder asked for alone that fails before a file is put back leaves the page
    // in the pass as it was, taking messages again; one inside an Abandon or a close goes on from
    // its row.
    if (input.within === TakeOutWithin.Alone && row.step < TakeOutStep.Checked)
      deps.state.write((ctx) => {
        deleteTakeOut(ctx, key, replaced);
      });
    throw error;
  }

  const keptBaseSha = row.keptBaseSha;
  if (keptBaseSha === null) throw new ConflictError(`The take-out of ${task.title} kept nothing`);
  const project = getProject(db, pass.projectId);
  const repo = passCheckout(db, pass);
  if (row.step < TakeOutStep.PutBack) {
    const keptSha = row.keptSha;
    // Read only before the put-back: inside an Abandon a restart past it may find the kept commit
    // deleted and pruned.
    const files =
      keptSha === null
        ? []
        : (await git.filesChangedBetween(repo, keptBaseSha, keptSha)).filter(
            pageMatcher(db, project, getTask(db, task.id), pass.id),
          );
    let left: string[] = [];
    // A folder on another branch holds that branch's files: the pass's are never written into it.
    const on = await git.currentBranch(repo);
    const offBranch = on !== passBranch(db, pass);
    if (!offBranch && keptSha !== null) {
      const leftAlready = new Set(row.left);
      const touched = new Set(await git.filesChangedBetween(repo, pass.startSha, keptBaseSha));
      const before = pass.startSha;
      const putBack = files.filter((path) => !leftAlready.has(path));
      const expect = await Promise.all(
        putBack.map(async (path) => ({ path, blob: await git.blobAt(repo, keptSha, path) })),
      );
      const restored = await git.restoreFiles(
        repo,
        putBack.map((path) => ({ path, from: touched.has(path) ? keptBaseSha : before })),
        expect,
      );
      ({ left } = restored);
      // The page's files go back as they were before the pass, outside every claim once step 5
      // releases the page: they are 10db's writes, not a lane's.
      await deps.wrote(repo, restored.written);
      await git.refreshIndex(repo, restored.written);
    }
    // Every hold the stop left open is kept first: a Drop chosen for it has its change, and none
    // stays open once the page has left, with its claim released. A folder off the pass's branch
    // holds another branch's files, so nothing of the page can be kept: its holds are let go.
    for (const hold of openHolds(db, pass.id).filter((h) => h.taskId === task.id)) {
      if (offBranch) letGoHold(deps, hold.claimId, `Your folder was on ${on ?? 'a detached HEAD'}`);
      else await keepOrLetGo(deps, hold.claimId);
    }
    // The shared changes chosen Drop, newest first, so each later one is back before an earlier.
    const kept: string[] = [];
    for (const seq of offBranch ? [] : [...row.drops].sort((a, b) => b - a)) {
      const dropped = await dropShared(deps, {
        passId: pass.id,
        seq,
        force: input.within !== TakeOutWithin.Alone,
      });
      if (dropped.refused !== null)
        kept.push(`Shared change ${String(seq)} is kept on the chain: ${dropped.refused}.`);
      left = [...left, ...dropped.left];
    }
    const changed = left;
    row = deps.state.write((ctx) => {
      if (offBranch)
        insertSystemNotice(
          ctx,
          task.id,
          `Your folder was on ${on ?? 'a detached HEAD'}, not on the pass's branch, so the page's files were left as they are.`,
        );
      if (changed.length > 0)
        insertSystemNotice(
          ctx,
          task.id,
          `Left as they are, because they changed after they were checked:\n${listed(changed)}`,
        );
      for (const line of kept) insertSystemNotice(ctx, task.id, line);
      return advanceTakeOut(ctx, key, {
        step: TakeOutStep.PutBack,
        left: [...row.left, ...changed],
      });
    });
  }

  if (row.step < TakeOutStep.Done && row.discarded) {
    deps.inbox.cancelForWorkstream(workstreamId);
    // An Abandon or a Discard deletes the page's changes: the pass's kept ref and any saved work the task carried
    // in go before the row forgets them, so a restart between the two deletes nothing more and
    // writes the same row.
    await deleteAbandonedWork(deps, { repo, taskId: task.id, passId: pass.id });
    deps.state.write((ctx) => {
      leavePassForBoard(ctx, {
        taskId: task.id,
        passId: pass.id,
        kept: null,
        files: 0,
        abandoned: true,
        discarded: input.within !== TakeOutWithin.Abandon,
      });
    });
    row = { ...row, step: TakeOutStep.Done };
  }
  if (row.step < TakeOutStep.Done) {
    deps.inbox.cancelForWorkstream(workstreamId);
    // Work saved from an earlier take-out that is still not in the folder is never written over:
    // with no new work it stays as it is, else the new kept commit is made on it too.
    const earlier = getTaskKeptWork(db, task.id);
    const moved =
      row.keptSha === null
        ? null
        : await git.moveKeptRef(
            repo,
            passKeptRef(pass.id, task.id),
            keptRef(task.id),
            earlier === null
              ? undefined
              : { sha: earlier.keptSha, base: earlier.keptBaseSha, workBase: keptBaseSha },
          );
    const kept = moved === null ? earlier : { keptSha: moved, keptBaseSha, claims: [] };
    const held =
      kept === null ? [] : await git.filesChangedBetween(repo, kept.keptBaseSha, kept.keptSha);
    deps.state.write((ctx) => {
      leavePassForBoard(ctx, { taskId: task.id, passId: pass.id, kept, files: held.length });
    });
    row = { ...row, step: TakeOutStep.Done };
  }
  return {
    taskId: task.id,
    passId: pass.id,
    tookOut: true,
    keptSha: row.keptSha,
    stillChanging,
    left: [...row.left],
  };
}

/**
 * Takes a task out of its pass as a job under the project's delivery key, as a pass opens, so it never
 * interleaves with an opening, another take-out or an Abandon. The shared changes chosen Drop are
 * recorded on the take-out's row, so a restart follows them.
 */
export function takeOut(deps: TakeOutDeps, input: TakeOutInput): Promise<TakeOutResultDto> {
  const task = getTask(deps.state.db, input.taskId);
  return new Promise<TakeOutResultDto>((resolve, reject) => {
    deps.jobs.run(
      jobKey({ projectId: task.projectId, worktreePath: null }, JobQueue.Cut),
      async () => {
        try {
          resolve(await takeOutSteps(deps, input));
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      },
    );
  });
}
