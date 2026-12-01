import {
  AbandonStep,
  BatchState,
  PassState,
  TakeOutStep,
  WorkstreamState,
  type PassAbandonedDto,
  type PassDto,
  type PassId,
  type PassSharedChangeDto,
  type TaskDto,
} from '@10db/contracts';
import {
  abandonPassAndBatch,
  deleteSignOffWait,
  getAbandonStep,
  getBatch,
  getPass,
  getProject,
  passCopyFacts,
  getTask,
  getWorkstreamRow,
  listPassTakeOuts,
  listPassTasks,
  listSharedChanges,
  listSignOffWaits,
  openHolds,
  setAbandonStep,
  transitionBatch,
  type DbReader,
  type WriteContext,
} from '@10db/db';
<<<<<<< 5b8630d65e002821950ab285c5bed48609a3e2a1
import { jobKey, JobQueue } from '../delivery';
import { shellWord, type Git } from '../git';
import { CardTier, decidedByBuilder, flagCard, postNotice, withdrawCard } from '../inbox';
import {
  PASS_CARD_DETAIL,
  PASS_CARD_KIND,
  PassCardKind,
  switchRefusal,
  withdrawFolderCard,
} from './folder';
import { passBranch, readKeptRef, type PassWorkDeps } from './kept-work';
||||||| 9b2b31d5b
import { jobKey, JobQueue } from '../delivery';
import { shellWord } from '../git';
import { CardTier, decidedByBuilder, flagCard, postNotice, withdrawCard } from '../inbox';
import { PASS_CARD_DETAIL, PASS_CARD_KIND, PassCardKind, withdrawFolderCard } from './folder';
import { passBranch, readKeptRef, type PassWorkDeps } from './kept-work';
=======
import {
  jobKey,
  JobQueue,
  PassCopyMissingError,
  passCheckout,
  withdrawWaitCards,
} from '../delivery';
import { withdrawFolderCard } from './folder';
import { passBranch, readKeptRef } from './kept-work';
>>>>>>> ab3440bae453b40080a6ab11f935a5b652449576
import { keepOrLetGo } from './shared-chain';
import { dropShared } from './shared-drop';
import { sharedRef } from './shared-hold';
import {
  deleteAbandonedWork,
  leaveAbandonedPass,
  leaveUnstartedPass,
  takeOutSteps,
  TakeOutWithin,
  type TakeOutDeps,
} from './take-out';

// Workbench spec §5.4 (D23): Abandon Pass is the exit that always works. Each unsigned page's files go
// back to their state before the pass and its changes are deleted, a task the pass made for it leaves
// the Board, and the pass and its batch end ABANDONED, step by recorded step (`passes.abandon_step`)
// so a restart goes on from the next.

/**
 * What an Abandon needs: a take-out's, and the stop of what ships for the pass (its pull request's
 * checks and its close's job), which a restart has none of.
 */
export type AbandonDeps = TakeOutDeps & {
  readonly stopShip?: (passId: PassId) => Promise<void>;
  /** Stops the run making the pass's copy, and the setup inside it, and waits until it has ended. */
  readonly stopCopy?: (passId: PassId) => Promise<void>;
  /** Takes the pass's copy away (`retirePassCopy`): its app, its teardown and its worktree, then `gone`. */
  readonly retireCopy?: (passId: PassId) => Promise<void>;
};

/** Where the shared chain was when an Abandon began dropping: the drops after it are the Abandon's. */
const abandonMarkRef = (pass: PassId): string => `refs/10db/passes/${pass}/abandon-from`;

/** A file an Abandon left as it was, with the page it belongs to. */
interface LeftFile {
  readonly path: string;
  readonly page: string;
}

/** Whether the page is signed off: its run is DONE, so an Abandon leaves it as landed. */
function signedOff(db: DbReader, task: TaskDto): boolean {
  return (
    task.workstreamId !== null &&
    getWorkstreamRow(db, task.workstreamId).state === WorkstreamState.Done
  );
}

/** What the pass's take-outs put back and left, read from their rows. */
function takenOut(db: DbReader, pass: PassDto) {
  const rows = listPassTakeOuts(db, pass.id).filter((row) => row.step === TakeOutStep.Done);
  return {
    reverted: rows.map((row) => row.taskId),
    left: rows.flatMap((row) =>
      row.left.map((path): LeftFile => ({ path, page: getTask(db, row.taskId).title })),
    ),
    rows,
  };
}

/**
 * The shared changes this Abandon dropped: the drop rows whose commits the chain did not hold when
 * its step 4 began (`abandonMarkRef`), and each of their files not back on disk: one an Abandon's
 * drop left because it changed since it was checked. A file is compared with the last of those drops
 * that names it, since drops go newest first and the last puts it back furthest.
 */
async function droppedShared(deps: TakeOutDeps, pass: PassDto) {
  const db = deps.state.db;
  const repo = getProject(db, pass.projectId).repoPath;
  // A pass whose copy is already gone (a restart after the retire) has no files left to compare.
  const copy = ((): string | null => {
    try {
      return passCheckout(db, pass);
    } catch (error) {
      if (error instanceof PassCopyMissingError) return null;
      throw error;
    }
  })();
  const before = await readKeptRef(deps.git, repo, abandonMarkRef(pass.id));
  const drops: PassSharedChangeDto[] = [];
  for (const change of listSharedChanges(db, pass.id))
    if (
      change.dropOf !== null &&
      (before === null || !(await deps.git.isAncestor(repo, change.sha, before)))
    )
      drops.push(change);
  const last = new Map<string, PassSharedChangeDto>();
  for (const drop of drops) for (const path of drop.paths) last.set(path, drop);
  const left: LeftFile[] = [];
  for (const file of copy === null ? [] : await deps.git.hashOnDisk(copy, [...last.keys()])) {
    const drop = last.get(file.path);
    if (drop && file.blob !== (drop.blobs[file.path] ?? null))
      left.push({ path: file.path, page: `a shared change of ${getTask(db, drop.taskId).title}` });
  }
  return {
    drops: drops.map((d) => ({ seq: d.dropOf ?? d.seq, paths: [...d.paths] })),
    left,
  };
}

/**
<<<<<<< 5b8630d65e002821950ab285c5bed48609a3e2a1
 * The confirm's own words for what an Abandon did to the pages, by label: those whose changes were
 * deleted, then those signed off, which stay.
 */
function pagesLine(db: DbReader, pass: PassDto): string {
  const areas = passAreasOf(db, pass.id);
  const label = (task: TaskDto): string =>
    pageLabel(pageOf(areas, task) ?? { name: task.areas[0] ?? task.title });
  // The pages whose changes were deleted, by this Abandon or a Discard before it: not one taken out
  // with its work kept.
  // A page discarded and then added back is the pass's again: what became of it is said below.
  const discards = takenOut(db, pass)
    .rows.filter((row) => row.discarded && getTask(db, row.taskId).passId !== pass.id)
    .map((row) => label(getTask(db, row.taskId)));
  const stays = listPassTasks(db, pass.id).filter((task) => signedOff(db, task));
  return [
    discards.length > 0 ? `Discards: ${discards.join(', ')} (their changes are deleted).` : '',
    stays.length > 0 ? `Stays: ${stays.map(label).join(', ')} (committed).` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Says, or says again, what an Abandon leaves: where the folder is, the pages whose changes it
 * deleted and those that stay, each file left as it was with its page, and a pull request no longer
 * watched. While the folder stays on the pass's branch it is a card that offers the move back to the
 * branch the pass came from. With no move to offer it asks nothing, so it is a notice, and a card
 * still open for the pass (the folder was moved off its branch since) is withdrawn in the same write.
 */
export function raiseAbandonCard(
  deps: PassWorkDeps,
  pass: PassDto,
  input: {
    readonly on: string | null;
    readonly left: readonly LeftFile[];
    readonly pullRequest: string | null;
    readonly why?: string;
    /** Where the pass's commits are found besides its branch, when 10db moved the folder back for that reason. */
    readonly heldBy?: string;
  },
): void {
  const branch = passBranch(deps.state.db, pass);
  const stays = input.on === branch;
  const where = input.on ?? 'a detached HEAD';
  const parts = [
    stays
      ? input.heldBy === undefined
        ? `Your folder stays on ${branch}, which holds what the pass landed. Merge it into ${pass.returnBranch} with \`git merge ${shellWord(branch)}\`, or move to ${pass.returnBranch}, which takes the landed pages off the screen and keeps them on ${branch}.`
        : `Your folder stays on ${branch}. Every commit on it is already on ${input.heldBy}, so there is nothing to merge: move to ${pass.returnBranch}.`
      : input.heldBy === undefined
        ? `Your folder is on ${where}.`
        : `Your folder is back on ${where}: every commit on ${branch} is already on ${input.heldBy}, so there was nothing to merge.`,
  ];
  const pages = pagesLine(deps.state.db, pass);
  if (pages !== '') parts.push(pages);
  if (input.left.length > 0)
    parts.push(
      `Left as they are, because they kept changing:\n${input.left.map((f) => `- ${f.path} (${f.page})`).join('\n')}`,
    );
  if (input.pullRequest !== null)
    parts.push(
      `Its pull request stays open and is no longer watched: ${input.pullRequest}. Close it on GitHub if it is not wanted.`,
    );
  if (input.why !== undefined) parts.push(`10db could not move it: ${input.why}`);
  const title = `UI Workbench pass "${pass.name}" was abandoned`;
  const body = parts.join('\n\n');
  deps.state.write((ctx) => {
    if (!stays) {
      const open = findOpenByFoldKey(ctx.tx, pass.projectId, passAbandonCardKey(pass.id));
      if (open) withdrawCard(ctx, open.id);
      postNotice(ctx, {
        tier: CardTier.Notice,
        projectId: pass.projectId,
        taskId: null,
        key: passAbandonCardKey(pass.id),
        tone: 'info',
        line: title,
        body,
      });
      return;
    }
    flagCard(ctx, {
      projectId: pass.projectId,
      workstreamId: null,
      tier: CardTier.Ask,
      urgency: Urgency.Normal,
      closesWhen: { by: 'withdrawn', when: 'the folder moves to the return branch (abandon)' },
      decision: decidedByBuilder(BuilderOwns.YourHands),
      title,
      body,
      foldKey: passAbandonCardKey(pass.id),
      ...(input.why === undefined ? {} : { refresh: true }),
      detail: { [PASS_CARD_DETAIL]: pass.id, [PASS_CARD_KIND]: PassCardKind.Abandon },
      options: [
        {
          label: moveToLabel(pass.returnBranch),
          description: `Checks out ${pass.returnBranch} in Your folder, keeping uncommitted changes; refused while one lies where the switch writes`,
        },
      ],
    });
  });
}

/** Withdraws the card an Abandon left, if it is open. */
export function withdrawAbandonCard(deps: PassWorkDeps, pass: PassDto): void {
  deps.state.write((ctx) => {
    const card = findOpenByFoldKey(ctx.tx, pass.projectId, passAbandonCardKey(pass.id));
    if (card) withdrawCard(ctx, card.id);
  });
}

/**
 * Where every commit of the pass's `branch` is found besides it: the return branch, or origin's copy
 * of it. `sha` is the local return branch's tip, where the folder goes. Null when the branch holds a
 * commit neither has, or the return branch is gone.
 */
async function heldByReturnBranch(
  git: Git,
  repo: string,
  pass: PassDto,
  branch: string,
): Promise<{ readonly heldBy: string; readonly sha: string } | null> {
  const tip = await git.branchTip(repo, branch);
  const sha = await git.branchTip(repo, pass.returnBranch);
  if (tip === null || sha === null) return null;
  if (await git.isAncestor(repo, tip, sha)) return { heldBy: pass.returnBranch, sha };
  const remote = await git.remoteTrackingCommit(repo, pass.returnBranch);
  if (remote !== null && (await git.isAncestor(repo, tip, remote)))
    return { heldBy: `origin/${pass.returnBranch}`, sha };
  return null;
}

/**
||||||| 9b2b31d5b
 * The confirm's own words for what an Abandon did to the pages, by label: those whose changes were
 * deleted, then those signed off, which stay.
 */
function pagesLine(db: DbReader, pass: PassDto): string {
  const areas = passAreasOf(db, pass.id);
  const label = (task: TaskDto): string =>
    pageLabel(pageOf(areas, task) ?? { name: task.areas[0] ?? task.title });
  // The pages whose changes were deleted, by this Abandon or a Discard before it: not one taken out
  // with its work kept.
  // A page discarded and then added back is the pass's again: what became of it is said below.
  const discards = takenOut(db, pass)
    .rows.filter((row) => row.discarded && getTask(db, row.taskId).passId !== pass.id)
    .map((row) => label(getTask(db, row.taskId)));
  const stays = listPassTasks(db, pass.id).filter((task) => signedOff(db, task));
  return [
    discards.length > 0 ? `Discards: ${discards.join(', ')} (their changes are deleted).` : '',
    stays.length > 0 ? `Stays: ${stays.map(label).join(', ')} (committed).` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Says, or says again, what an Abandon leaves: where the folder is, the pages whose changes it
 * deleted and those that stay, each file left as it was with its page, and a pull request no longer
 * watched. While the folder stays on the pass's branch it is a card that offers the move back to the
 * branch the pass came from. With no move to offer it asks nothing, so it is a notice, and a card
 * still open for the pass (the folder was moved off its branch since) is withdrawn in the same write.
 */
export function raiseAbandonCard(
  deps: PassWorkDeps,
  pass: PassDto,
  input: {
    readonly on: string | null;
    readonly left: readonly LeftFile[];
    readonly pullRequest: string | null;
    readonly why?: string;
  },
): void {
  const branch = passBranch(deps.state.db, pass);
  const stays = input.on === branch;
  const where = input.on ?? 'a detached HEAD';
  const parts = [
    stays
      ? `Your folder stays on ${branch}, which holds what the pass landed. Merge it into ${pass.returnBranch} with \`git merge ${shellWord(branch)}\`, or move to ${pass.returnBranch}, which takes the landed pages off the screen and keeps them on ${branch}.`
      : `Your folder is on ${where}.`,
  ];
  const pages = pagesLine(deps.state.db, pass);
  if (pages !== '') parts.push(pages);
  if (input.left.length > 0)
    parts.push(
      `Left as they are, because they kept changing:\n${input.left.map((f) => `- ${f.path} (${f.page})`).join('\n')}`,
    );
  if (input.pullRequest !== null)
    parts.push(
      `Its pull request stays open and is no longer watched: ${input.pullRequest}. Close it on GitHub if it is not wanted.`,
    );
  if (input.why !== undefined) parts.push(`10db could not move it: ${input.why}`);
  const title = `UI Workbench pass "${pass.name}" was abandoned`;
  const body = parts.join('\n\n');
  deps.state.write((ctx) => {
    if (!stays) {
      const open = findOpenByFoldKey(ctx.tx, pass.projectId, passAbandonCardKey(pass.id));
      if (open) withdrawCard(ctx, open.id);
      postNotice(ctx, {
        tier: CardTier.Notice,
        projectId: pass.projectId,
        taskId: null,
        key: passAbandonCardKey(pass.id),
        tone: 'info',
        line: title,
        body,
      });
      return;
    }
    flagCard(ctx, {
      projectId: pass.projectId,
      workstreamId: null,
      tier: CardTier.Ask,
      urgency: Urgency.Normal,
      closesWhen: { by: 'withdrawn', when: 'the folder moves to the return branch (abandon)' },
      decision: decidedByBuilder(BuilderOwns.YourHands),
      title,
      body,
      foldKey: passAbandonCardKey(pass.id),
      ...(input.why === undefined ? {} : { refresh: true }),
      detail: { [PASS_CARD_DETAIL]: pass.id, [PASS_CARD_KIND]: PassCardKind.Abandon },
      options: [
        {
          label: moveToLabel(pass.returnBranch),
          description: `Checks out ${pass.returnBranch} in Your folder, keeping uncommitted changes; refused while one lies where the switch writes`,
        },
      ],
    });
  });
}

/** Withdraws the card an Abandon left, if it is open. */
export function withdrawAbandonCard(deps: PassWorkDeps, pass: PassDto): void {
  deps.state.write((ctx) => {
    const card = findOpenByFoldKey(ctx.tx, pass.projectId, passAbandonCardKey(pass.id));
    if (card) withdrawCard(ctx, card.id);
  });
}

/**
=======
>>>>>>> ab3440bae453b40080a6ab11f935a5b652449576
 * Step 1 of an Abandon, in the caller's write: the pass is ABANDONING, and no sign-off is taken from
 * here on, so one waiting for a hold ends with it.
 */
function beginAbandon(ctx: WriteContext, passId: PassId): void {
  setAbandonStep(ctx, passId, AbandonStep.Abandoning);
  for (const wait of listSignOffWaits(ctx.tx, passId)) deleteSignOffWait(ctx, wait.taskId);
}

/**
 * Abandons the pass (spec §5.4) for a caller already holding the project's delivery key, going on
 * from the last step it recorded: 1 the pass is ABANDONING, so no message, sign-off or close is taken;
 * 2 a ship in flight is aborted (the pull request's checks, a close's job) and a shipping batch fails; 3 every session of the pass
 * is stopped, its last work kept; 4 each shared change not landed is dropped, newest first, its files
 * put back as its hold found them, with no refusal but the hash before each write; 5 each page still in the pass is taken out by the take-out's own steps, inside the
 * Abandon, so files that keep changing are left and named rather than stopping it, its changes are
 * deleted and a task the pass made for it is retired; 6 signed-off pages
 * stay as landed; 7 the pass and its batch are ABANDONED in one write; 8 where nothing landed, HEAD is
 * pointed back at the branch the pass came from, and the folder's own index is refreshed for the files
 * the take-outs wrote; a pass branch whose every commit is on the return branch or its remote-tracking
 * ref has nothing to merge, so the folder moves back and a notice says why. A card says where the
 * folder is when it stays, and names each file left.
 */
export async function abandonPassSteps(
  deps: AbandonDeps,
  passId: PassId,
): Promise<PassAbandonedDto> {
  const db = deps.state.db;
  let step = getAbandonStep(db, passId);
  const record = (next: AbandonStep): void => {
    deps.state.write((ctx) => {
      setAbandonStep(ctx, passId, next);
    });
    step = next;
  };
  const before = (next: AbandonStep): boolean => step === null || step < next;

  if (before(AbandonStep.Abandoning) || getPass(db, passId).state === PassState.Open) {
    deps.state.write((ctx) => {
      beginAbandon(ctx, passId);
    });
    step = AbandonStep.Abandoning;
  }
  if (before(AbandonStep.ShipAborted)) {
    // A ship in flight is aborted: the pull request's checks and the close's job, each waited for
    // to the end of its step; a batch the close was shipping fails, the edge to ABANDONED after.
    await deps.stopShip?.(passId);
    deps.state.write((ctx) => {
      const batch = getBatch(ctx.tx, getPass(ctx.tx, passId).batchId);
      if (batch.state === BatchState.Shipping)
        transitionBatch(ctx, batch.id, { to: BatchState.Failed, reason: 'the pass is abandoned' });
    });
    record(AbandonStep.ShipAborted);
  }
  // A copy that never reached `ready` has no work in it: the run making it stops, the pass ends, and the
  // copy goes, with nothing of Your folder to put back (state table row K).
  const facts = passCopyFacts(db, passId);
  if (facts.copyId !== null && !facts.everReady) {
    await deps.stopCopy?.(passId);
    for (const task of listPassTasks(db, passId))
      deps.state.write((ctx) => {
        leaveUnstartedPass(ctx, { taskId: task.id, passId });
      });
    if (before(AbandonStep.Abandoned))
      deps.state.write((ctx) => {
        abandonPassAndBatch(ctx, passId);
      });
    await deps.retireCopy?.(passId);
    if (before(AbandonStep.IndexRefreshed)) record(AbandonStep.IndexRefreshed);
    return {
      reverted: [],
      stays: [],
      left: [],
      droppedShared: [],
      pullRequestLeftOpen: null,
    };
  }
  if (before(AbandonStep.SessionsStopped)) {
    for (const task of listPassTasks(db, passId))
      if (task.workstreamId !== null) await deps.stopLane(task.workstreamId);
    record(AbandonStep.SessionsStopped);
  }
  if (before(AbandonStep.SharedDropped)) {
    // A folder off the pass's branch holds another branch's files: the take-outs leave them as
    // they are, and so does this step, so an Abandon still finishes.
    const pass = getPass(db, passId);
    const repo = getProject(db, pass.projectId).repoPath;
    const onBranch =
      (await deps.git.currentBranch(passCheckout(db, pass))) === passBranch(db, pass);
    // Where the chain was before this Abandon dropped anything, so its report names its own drops.
    const mark = abandonMarkRef(passId);
    const tip = await readKeptRef(deps.git, repo, sharedRef(passId));
    if (tip !== null && (await readKeptRef(deps.git, repo, mark)) === null)
      await deps.git.keepRef(repo, mark, tip);
    // A hold a stopped turn left open is kept first, so what it changed is dropped too.
    for (const hold of onBranch ? openHolds(db, passId) : []) await keepOrLetGo(deps, hold.claimId);
    const unlanded = listSharedChanges(db, passId)
      .filter((c) => c.dropOf === null && c.droppedBy === null && c.landedSha === null)
      .filter((c) => c.paths.length > 0)
      .map((c) => c.seq)
      .sort((a, b) => b - a);
    for (const seq of onBranch ? unlanded : [])
      await dropShared(deps, { passId, seq, force: true });
    record(AbandonStep.SharedDropped);
  }
  if (before(AbandonStep.PagesTakenOut)) {
    for (const task of listPassTasks(db, passId)) {
      if (signedOff(db, task)) continue;
      if (task.workstreamId === null) {
        // A page with no run has no take-out: its work goes and it leaves the pass as one does.
        const repo = getProject(db, getPass(db, passId).projectId).repoPath;
        await deleteAbandonedWork(deps, { repo, taskId: task.id, passId });
        deps.state.write((ctx) => {
          leaveAbandonedPass(ctx, { taskId: task.id, passId });
        });
      } else await takeOutSteps(deps, { taskId: task.id, within: TakeOutWithin.Abandon });
    }
    record(AbandonStep.PagesTakenOut);
  }
  // Step 6: signed-off pages stay as landed, their commits on the pass's branch.
  if (before(AbandonStep.SignedOffKept)) record(AbandonStep.SignedOffKept);
  if (before(AbandonStep.Abandoned)) {
    deps.state.write((ctx) => {
      abandonPassAndBatch(ctx, passId);
    });
    step = AbandonStep.Abandoned;
  }

  const pass = getPass(db, passId);
  // An abandoned pass waits for no folder: its card about one is over.
  withdrawFolderCard(deps, pass);
  // So is a close's wait for Your folder: its cards go with it.
  withdrawWaitCards(deps, pass.projectId, pass.batchId);
  const { git } = deps;
  const repo = getProject(db, pass.projectId).repoPath;
  const taken = takenOut(db, pass);
  const dropped = await droppedShared(deps, pass);
  const done = { ...taken, left: [...dropped.left, ...taken.left] };
  const pullRequest = getBatch(db, pass.batchId).prUrl;
  if (before(AbandonStep.IndexRefreshed)) {
    // A pass opened before copies lived in Your folder, on its branch: nothing landed when the branch
    // is still at its start, so the branch it came from holds the same commit, and naming it moves no
    // file. A pass with a copy leaves Your folder alone.
    if (passCopyFacts(db, passId).copyId === null) {
      const branch = passBranch(db, pass);
      if (
        (await git.currentBranch(repo)) === branch &&
        (await git.commitAt(repo, branch)) === pass.startSha
      )
<<<<<<< 5b8630d65e002821950ab285c5bed48609a3e2a1
        for (const path of await git.filesChangedBetween(repo, row.keptBaseSha, row.keptSha))
          if (!row.left.includes(path)) written.add(path);
    await git.refreshIndex(repo, [...written]);
    // A branch whose every commit is already on the return branch, or on origin's copy of it, has
    // nothing to merge: the folder goes back, and an Activity line says why instead of a card.
    let heldBy: string | undefined;
    let why: string | undefined;
    if ((await git.currentBranch(repo)) === branch) {
      const held = await heldByReturnBranch(git, repo, pass, branch);
      if (held !== null) {
        heldBy = held.heldBy;
        const outcome = await git.switchBack(
          repo,
          branch,
          { branch: pass.returnBranch, sha: held.sha },
          { keepChanges: true },
        );
        if (outcome.kind !== 'switched') why = switchRefusal(outcome);
      }
    }
    const on = await git.currentBranch(repo);
    if (
      on !== pass.returnBranch ||
      done.left.length > 0 ||
      pullRequest !== null ||
      heldBy !== undefined
    )
      raiseAbandonCard(deps, pass, {
        on,
        left: done.left,
        pullRequest,
        ...(heldBy === undefined ? {} : { heldBy }),
        ...(why === undefined ? {} : { why }),
      });
||||||| 9b2b31d5b
        for (const path of await git.filesChangedBetween(repo, row.keptBaseSha, row.keptSha))
          if (!row.left.includes(path)) written.add(path);
    await git.refreshIndex(repo, [...written]);
    const on = await git.currentBranch(repo);
    if (on !== pass.returnBranch || done.left.length > 0 || pullRequest !== null)
      raiseAbandonCard(deps, pass, { on, left: done.left, pullRequest });
=======
        await git.pointHeadAt({ repo, from: branch, to: pass.returnBranch, sha: pass.startSha });
      // A discarded page's kept commit is unnamed once its refs are deleted, and git may have pruned
      // it after a restart: the files of a commit no longer there are left to git's own refresh.
      const written = new Set<string>();
      for (const row of done.rows)
        if (
          row.keptSha !== null &&
          row.keptBaseSha !== null &&
          (await git.hasCommit(repo, row.keptSha)) &&
          (await git.hasCommit(repo, row.keptBaseSha))
        )
          for (const path of await git.filesChangedBetween(repo, row.keptBaseSha, row.keptSha))
            if (!row.left.includes(path)) written.add(path);
      await git.refreshIndex(repo, [...written]);
    }
    // Last, so the reads above still see the copy: its app, its teardown and its worktree go. The pass is
    // abandoned already: a retire that stops keeps the copy `retiring` with its card, never the Abandon.
    await deps.retireCopy?.(passId).catch((error: unknown) => {
      deps.logger.warn(
        { passId, err: error instanceof Error ? error.message : String(error) },
        'abandoned pass copy not retired',
      );
    });
>>>>>>> ab3440bae453b40080a6ab11f935a5b652449576
    record(AbandonStep.IndexRefreshed);
  }
  return {
    reverted: done.reverted,
    stays: listPassTasks(db, passId)
      .filter((task) => signedOff(db, task))
      .map((task) => task.id),
    left: done.left,
    droppedShared: dropped.drops,
    pullRequestLeftOpen: pullRequest,
  };
}

/**
 * Abandon Pass from its route (spec §5.4, D23): step 1's write decides, here and now, outside the
 * delivery key, since a close running under that key stops only at its next conditional write; a
 * closing pass is refused once its close has moved the return branch. What ships for the pass is
 * stopped next, still outside the key, then the steps go on as a job.
 */
export async function startAbandon(deps: AbandonDeps, passId: PassId): Promise<PassAbandonedDto> {
  deps.state.write((ctx) => {
    if (getPass(ctx.tx, passId).state !== PassState.Abandoning) beginAbandon(ctx, passId);
  });
  // A close holds the delivery key the Abandon's job waits for: its abort is raised out here.
  await deps.stopShip?.(passId);
  return abandonPass(deps, passId);
}

/**
 * Abandons the pass as a job under the project's delivery key, as a pass opens and a page is taken
 * out, so it never interleaves with either. Refused once the pass is neither open nor abandoning.
 */
export function abandonPass(deps: AbandonDeps, passId: PassId): Promise<PassAbandonedDto> {
  const pass = getPass(deps.state.db, passId);
  return new Promise<PassAbandonedDto>((resolve, reject) => {
    deps.jobs.run(
      jobKey({ projectId: pass.projectId, worktreePath: null }, JobQueue.Cut),
      async () => {
        try {
          resolve(await abandonPassSteps(deps, passId));
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      },
    );
  });
}
