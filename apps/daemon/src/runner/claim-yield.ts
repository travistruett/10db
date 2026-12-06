import {
  ClaimKind,
  endedOnBranch,
  LEFT_OUT_NOTICE_KEY,
  type InboxItemId,
  type WorkstreamId,
  WorkstreamState,
} from '@10db/contracts';
import {
  activeClaims,
  getProject,
  getTask,
  getTaskStartDirt,
  getWorkstreamRow,
  handTaskPaths,
  passAreasOf,
  passHoldingTask,
  forgetGrantedClaimOps,
  releaseClaim,
  releaseClaims,
  type DbReader,
  type StartDirtEntry,
  type WorkstreamRow,
} from '@10db/db';
import {
  checkoutOf,
  committedByRun,
  folderOwners,
  laneBranchOf,
  otherTasksRuns,
  pathsLanesCommitted,
} from '../delivery';
import type { StateStore } from '../events';
import type { Git } from '../git';
import { holdsOwner, owningClaim } from '../guard';
import { findClaimed, findInAnyClaim } from '../watcher';
import { fileFingerprint, withoutStartDirt } from './start-dirt';

/** What reading a run's uncommitted changes asks of git. */
export type ClaimGit = Pick<
  Git,
  'changedPaths' | 'branchTip' | 'hashOnDisk' | 'blobAt' | 'secretPaths' | 'mergeBase' | 'blobsAt'
>;

/**
 * The paths in the claims the workstream holds right now that git reports as changed, less those
 * still exactly as the checkout held them when the task first launched. A run on a lane branch has
 * committed a path the folder holds as the lane's tip does, though it differs from HEAD, and in the
 * project's folder a path another unfinished task's lane committed as the folder holds it is that
 * lane's. A secret file is never counted, or hashed: no commit takes it, so it is never work left
 * uncommitted.
 */
export async function claimedChanges(
  db: DbReader,
  git: ClaimGit,
  row: WorkstreamRow,
): Promise<string[]> {
  const project = getProject(db, row.projectId);
  const checkout = checkoutOf(db, row);
  const all = await git.changedPaths(checkout);
  const secret = new Set(await git.secretPaths(checkout, all));
  const changed = await uncommittedOnLane(
    git,
    row,
    checkout,
    all.filter((p) => !secret.has(p)),
  );
  // A pass lane's claims name the pass's own areas: the whole-project page for a pass of one.
  const pass = passHoldingTask(db, getTask(db, row.taskId));
  const inFolder = checkout === project.repoPath;
  let claimed: string[];
  if (pass || !inFolder) {
    const claims = activeClaims(db, row.id).map((c) => ({ kind: c.kind, name: c.name }));
    const areas = pass ? [...passAreasOf(db, pass.id)] : project.areas;
    // A pass's page covers every file its area matches; a separate copy's run holds what owns each file.
    claimed = (pass ? findInAnyClaim : findClaimed)(
      changed,
      { areas, hazards: project.hazards },
      claims,
    );
  } else {
    // In the project's own folder a path is the run that holds its owning claim's, whoever else is there.
    const owners = folderOwners(db, row.projectId, changed);
    claimed = changed.filter((p) => owners.get(p) === row.id);
  }
  // In the project's own folder, a file another task's unfinished lane committed as the folder holds
  // it is that lane's work, never this run's to commit.
  const others =
    checkout === project.repoPath && claimed.length > 0
      ? await pathsLanesCommitted(git, db, checkout, otherTasksRuns(db, row), claimed)
      : new Set<string>();
  const start = pass ? null : getTaskStartDirt(db, row.taskId);
  return withoutStartDirt(
    claimed.filter((p) => !others.has(p)),
    checkout,
    start,
  ).sort();
}

/**
 * Records the uncommitted edits under `claim` that `from` left in the checkout it shares with
 * `grantee`, which was just granted that claim, as `from`'s in the grantee's task record: the
 * grantee is not sent back to commit another task's half-done work. An edit `from` was itself handed,
 * untouched since, stays with the task that made it, and one that is the grantee's own comes back to
 * it. A path `from`'s record already counts as nobody's (the checkout's dirt at its launch, or one its
 * session named as another writer's) is not handed. Separate checkouts, one task's two workstreams
 * and a pass's page (charged with its pass's record) hand nothing, nor does a lane run. Answers the paths handed, sorted.
 */
export async function handOverEdits(
  deps: { readonly state: StateStore; readonly git: Pick<Git, 'changedPaths'> },
  handover: {
    readonly grantee: WorkstreamId;
    readonly from: WorkstreamId;
    readonly claim: { readonly kind: ClaimKind; readonly name: string };
  },
): Promise<string[]> {
  const db = deps.state.db;
  const to = getWorkstreamRow(db, handover.grantee);
  const giver = getWorkstreamRow(db, handover.from);
  if (to.taskId === giver.taskId) return [];
  // A lane run's files left the folder with its park, so there are none of its edits to hand over.
  if (laneBranchOf(giver) !== null) return [];
  const checkout = checkoutOf(db, to);
  if (checkoutOf(db, giver) !== checkout) return [];
  if (passHoldingTask(db, getTask(db, to.taskId))) return [];
  const project = getProject(db, to.projectId);
  const claimed = findClaimed(
    await deps.git.changedPaths(checkout),
    { areas: project.areas, hazards: project.hazards },
    [handover.claim],
  );
  const record = new Map((getTaskStartDirt(db, giver.taskId) ?? []).map((e) => [e.path, e]));
  const handed: { path: string; fingerprint: string | null; handedBy: WorkstreamId }[] = [];
  for (const path of claimed.sort()) {
    const fingerprint = fileFingerprint(checkout, path);
    const by = handedFrom(record.get(path), fingerprint, handover.from);
    if (by !== null && by !== handover.grantee) handed.push({ path, fingerprint, handedBy: by });
  }
  deps.state.write((ctx) => {
    handTaskPaths(ctx, to.taskId, handed);
  });
  return handed.map((e) => e.path);
}

/**
 * Whether a lane run in the project's own folder has changed files that belong to `claims` and that it owns
 * there, so giving the claims up needs its work moved first. Git unreadable counts as yes: the run's work may
 * be there.
 */
export async function ownsFolderWork(
  deps: { readonly state: StateStore; readonly git: Pick<Git, 'changedPaths'> },
  id: WorkstreamId,
  claims: readonly { readonly kind: ClaimKind; readonly name: string }[],
): Promise<boolean> {
  const db = deps.state.db;
  const run = getWorkstreamRow(db, id);
  if (laneBranchOf(run) === null) return false;
  let changed: readonly string[];
  try {
    changed = await deps.git.changedPaths(checkoutOf(db, run));
  } catch {
    return true;
  }
  const project = getProject(db, run.projectId);
  // A file owned by hazards is the given claims' when any of them is among its hazards: giving one
  // of them up leaves the run without the full set it needs to work the file.
  const given = changed.filter((path) => {
    const owner = owningClaim(path, project);
    if (owner.kind === 'hazards')
      return owner.names.some((name) =>
        claims.some((c) => c.kind === ClaimKind.Hazard && c.name === name),
      );
    return holdsOwner(path, project, claims);
  });
  const owners = folderOwners(db, run.projectId, given);
  return given.some((path) => owners.get(path) === id);
}

/** Whose edit a path the giver leaves is, by the giver's record of it; null when it is nobody's. */
function handedFrom(
  entry: StartDirtEntry | undefined,
  fingerprint: string | null,
  giver: WorkstreamId,
): WorkstreamId | null {
  if (entry === undefined) return giver;
  if (entry.leftBy !== undefined) return null;
  if (entry.fingerprint !== fingerprint) return giver;
  return entry.handedBy ?? null;
}

/** `changed` less each path the folder holds as the run's lane tip has it; all of it off a lane. */
async function uncommittedOnLane(
  git: ClaimGit,
  row: WorkstreamRow,
  checkout: string,
  changed: readonly string[],
): Promise<string[]> {
  const lane = laneBranchOf(row);
  const tip = lane === null ? null : await git.branchTip(checkout, lane.lane);
  if (tip === null || changed.length === 0) return [...changed];
  const onDisk = new Map((await git.hashOnDisk(checkout, changed)).map((e) => [e.path, e.blob]));
  const left: string[] = [];
  for (const path of changed)
    if ((onDisk.get(path) ?? null) !== (await git.blobAt(checkout, tip, path))) left.push(path);
  return left;
}

/** Whether the run's lane branch holds commits: its folder then holds work the base lacks. */
async function holdsLaneWork(db: DbReader, git: ClaimGit, row: WorkstreamRow): Promise<boolean> {
  const lane = laneBranchOf(row);
  return lane !== null && (await git.branchTip(checkoutOf(db, row), lane.lane)) !== null;
}

/**
 * A workstream parked on a question to a person lets go of its claims when its checkout holds nothing
 * uncommitted in any of them, so the people it waits for do not stall the tasks that need the same
 * areas; the scheduler asks for them again, like any queued task's, when the answer requeues it. With
 * any edit left uncommitted under any claim it keeps every claim: those edits stay the waiting task's,
 * and a partial release could leave it holding one claim while another task holds the other and waits
 * for it, which no check would see. A pass's page holds its pass's areas for the pass's life and never
 * lets go. Answers whether the claims were released.
 */
export async function yieldClaimsWhileWaiting(
  deps: { readonly state: StateStore; readonly git: ClaimGit },
  id: WorkstreamId,
  inboxId: InboxItemId,
): Promise<boolean> {
  const db = deps.state.db;
  const waiting = (row: WorkstreamRow): boolean =>
    row.currentSessionId === null &&
    (row.state === WorkstreamState.WaitingHuman
      ? // A run held on a red base waits on the card the same way; the base fix may need its areas.
        (row.nextAction.kind === 'answer' || row.nextAction.kind === 'base_red') &&
        row.nextAction.inboxId === inboxId
      : // A run that ended holding only its branch waits on its one card.
        endedOnBranch(row) && 'inboxId' in row.nextAction && row.nextAction.inboxId === inboxId);
  const before = getWorkstreamRow(db, id);
  if (!waiting(before) || passHoldingTask(db, getTask(db, before.taskId))) return false;
  // A run with commits on its lane branch has unlanded work in the folder, under its claims.
  if (await holdsLaneWork(db, deps.git, before).catch(() => true)) return false;
  // A run with commits on its batch's branch has unshipped work there: a sibling that took its claims
  // could edit the same lines, and its release or leave-out would collide with them.
  // A run its batch left out had them reverted: only the dirty-tree rule below decides for it.
  if (
    endedOnBranch(before) &&
    before.batchId !== null &&
    before.notice?.key !== LEFT_OUT_NOTICE_KEY &&
    committedByRun(db, before).size > 0
  )
    return false;
  // A checkout git can't read is not known to be clean: nothing is released.
  const dirty = await claimedChanges(db, deps.git, before).catch(() => null);
  if (dirty === null || dirty.length > 0) return false;
  return deps.state.write((ctx) => {
    // The answer, a stop or a restart may have moved it while git was read.
    if (!waiting(getWorkstreamRow(ctx.tx, id))) return false;
    if (releaseClaims(ctx, id) === 0) return false;
    // A claim granted mid-session is gone: a repeat of its call asks again.
    forgetGrantedClaimOps(ctx, id);
    return true;
  });
}

/**
 * A run with no lane branch that waits on the builder (a check, a plan, a question) lets go of the folder
 * claim alone when its checkout holds nothing uncommitted in its claims, so a waiting person does not stall
 * every folder task; its area and hazard claims stay as they are, and its next launch asks for the folder
 * again. With an edit left uncommitted it keeps the folder, and git unreadable counts as an edit. A lane run
 * is parked instead (`owedPark`); a pass's page never holds the folder. Answers whether it was released.
 */
export async function yieldFolderWhileWaiting(
  deps: { readonly state: StateStore; readonly git: ClaimGit },
  id: WorkstreamId,
): Promise<boolean> {
  const db = deps.state.db;
  const waiting = (row: WorkstreamRow): boolean =>
    row.state === WorkstreamState.WaitingHuman &&
    row.currentSessionId === null &&
    laneBranchOf(row) === null;
  const before = getWorkstreamRow(db, id);
  if (!waiting(before) || passHoldingTask(db, getTask(db, before.taskId))) return false;
  if (!activeClaims(db, id).some((c) => c.kind === ClaimKind.Folder)) return false;
  const dirty = await claimedChanges(db, deps.git, before).catch(() => null);
  if (dirty === null || dirty.length > 0) return false;
  return deps.state.write((ctx) => {
    // The answer, a stop or a restart may have moved it while git was read.
    if (!waiting(getWorkstreamRow(ctx.tx, id))) return false;
    const folder = activeClaims(ctx.tx, id).find((c) => c.kind === ClaimKind.Folder);
    return folder !== undefined && releaseClaim(ctx, folder.id);
  });
}
