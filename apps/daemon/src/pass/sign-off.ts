import {
  AreaRole,
  ConflictError,
  endedOnBranch,
  EventType,
  InboxKind,
  InboxState,
  isFromAgent,
  Answerer,
  pageLabel,
  PASS_SIGN_OFF_CHOICE,
  PassState,
  TaskMessageAuthor,
  TaskMessageKind,
  Title,
  WorkstreamState as S,
  type PassDto,
  type PassHoldDto,
  type PassId,
  type NextAction,
  type PassSignOffDto,
  type TaskDto,
  type TaskId,
  type WorkstreamId,
  type WorkstreamState,
} from '@10db/contracts';
import {
  clearLease,
  deleteSignOffWait,
  getInboxItem,
  getPass,
  getPassProgress,
  getProject,
  getSharedChange,
  getTask,
  getWorkstreamRow,
  insertSignOffWait,
  insertSystemNotice,
  lastSignOffTitle,
  latestPassTurn,
  listPassTasks,
  listPassesIn,
  listSharedChanges,
  listSignOffWaits,
  listTaskThreadRows,
  markPassTurnAnswered,
  passHoldingTask,
  patchTask,
  releaseClaims,
  setTaskStatus,
  transitionWorkstream,
  updateInboxItem,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { hasPageTaskTitle, jobKey, JobQueue, passCheckout, refuseBeforeReady } from '../delivery';
import { withdrawFailedCard } from '../inbox';
import type { EventBus } from '../events';
import type { Git } from '../git';
import { foldHandEdits } from './hand-edits';
import { pageMatcher, passBranch, passKeptRef, readKeptRef, type PassWorkDeps } from './kept-work';
import {
  closeHoldsOf,
  keepOrLetGo,
  landOnBranch,
  landSharedChanges,
  sharedNeeded,
  type LandedShared,
} from './shared-chain';
import {
  DESCRIBE_DIFF_BYTES,
  type DescribePage,
  type PageChange,
  type PageDescription,
} from './sign-off-description';
import type { StopPassLane } from './take-out';

// Workbench spec §9.2: Sign Off ends the page's session, then lands, in one critical section under
// the project's delivery key, the shared changes the page needs in chain order and the page's own
// files as one commit, and ends the page's run in one write. A sign-off that needs a hold still open
// in another page's turn waits on a row, so a restart finds it.

export const SignOffFrom = {
  /** The builder, on a Ready page: its route, or Sign Off on its `check` item. */
  Page: 'page',
  /** A sign-off that waited for another page's hold: it goes on only while its wait row stands. */
  Wait: 'wait',
  /** A close's Sign Off Now: the pass is closing, and the page may be in any state. */
  Close: 'close',
} as const;
export type SignOffFrom = (typeof SignOffFrom)[keyof typeof SignOffFrom];

export interface SignOffInput {
  readonly taskId: TaskId;
  readonly from: SignOffFrom;
}

export type SignOffOutcome =
  | {
      readonly kind: 'signed_off';
      /** The page's commit; null when it had no file to land. */
      readonly landedSha: string | null;
      readonly files: readonly string[];
      /** The chain numbers this sign-off landed, its own and the ones it needed. */
      readonly sharedLanded: readonly number[];
    }
  | { readonly kind: 'waiting'; readonly waitsFor: PassHoldDto }
  | { readonly kind: 'not_now'; readonly reason: string };

/**
 * What a sign-off needs: the pass's work in the folder and the runner's stop, who describes what the
 * page changed (a model on the project's account), and who hears that it moved the pass's branch (the
 * pass's open pull request is pushed to).
 */
export type SignOffDeps = PassWorkDeps & {
  readonly stopLane: StopPassLane;
  readonly describePage: DescribePage;
  readonly committed: (passId: PassId) => void;
};

/**
 * The run's path to DONE once step 0 has stopped it (spec §9.2), by the edges that exist, since none
 * goes there straight from most states; null where a sign-off cannot follow (a turn running again,
 * the builder at the keyboard, or a run that ended otherwise). DONE itself needs nothing more.
 */
export function signOffPath(run: {
  readonly state: WorkstreamState;
  readonly nextAction: NextAction;
}): readonly WorkstreamState[] | null {
  // A run held on its branch waits on its card: a sign-off does not answer it.
  if (endedOnBranch(run)) return null;
  switch (run.state) {
    case S.WaitingHuman:
      return [S.Verifying, S.Done];
    case S.Queued:
      return [S.Starting, S.Verifying, S.Done];
    case S.Held:
    case S.PausedLimit:
      return [S.Queued, S.Starting, S.Verifying, S.Done];
    case S.Starting:
      return [S.Verifying, S.Done];
    case S.Verifying:
      return [S.Done];
    case S.Done:
      return [];
    case S.Running:
    case S.Failed:
    case S.Cancelled:
      return null;
  }
}

/**
 * Whether the run waits on the builder with the page Ready: its `check` item is open, or, for a
 * sign-off already asked, closed by its own Sign Off (the card closes with that answer).
 */
function isReady(db: DbReader, id: WorkstreamId, asked = false): boolean {
  const row = getWorkstreamRow(db, id);
  if (row.state !== S.WaitingHuman || row.nextAction.kind !== 'pass_review') return false;
  const item = getInboxItem(db, row.nextAction.inboxId);
  if (item.kind !== InboxKind.Check) return false;
  return (
    item.state === InboxState.Open ||
    (asked && item.state === InboxState.Resolved && item.answer?.choice === PASS_SIGN_OFF_CHOICE)
  );
}

/**
 * Whether the page's sign-off is in flight: its Ready item closed by its Sign Off while the run still
 * waits on it (spec §9.2 step 0, "Signing off…"). A sign-off that does not land opens it again.
 */
export function signingOff(db: DbReader, id: WorkstreamId): boolean {
  return isReady(db, id, true) && !isReady(db, id);
}

/** Closes the page's open Ready item with its Sign Off, so the page reads as signing off. */
function markSigningOff(ctx: WriteContext, ws: WorkstreamId): void {
  const row = getWorkstreamRow(ctx.tx, ws);
  if (row.state !== S.WaitingHuman || row.nextAction.kind !== 'pass_review') return;
  const item = getInboxItem(ctx.tx, row.nextAction.inboxId);
  if (item.kind === InboxKind.Check && item.state === InboxState.Open)
    updateInboxItem(ctx, item.id, {
      state: InboxState.Resolved,
      answer: { choice: PASS_SIGN_OFF_CHOICE, answerer: Answerer.Builder },
    });
}

/**
 * Why the builder's Sign Off on the page is refused now, or null: the pass must be open, hold the
 * page, and the page be Ready. The route and the check item's answer both ask it.
 */
export function signOffRefusal(db: DbReader, passId: PassId, taskId: TaskId): string | null {
  const pass = getPass(db, passId);
  const task = getTask(db, taskId);
  if (pass.state !== PassState.Open)
    return `Pass "${pass.name}" is ${pass.state.toLowerCase()}: a page is signed off only while it is open`;
  if (passHoldingTask(db, task)?.id !== passId)
    return `${task.title} is not a page of pass "${pass.name}"`;
  if (task.workstreamId === null || !isReady(db, task.workstreamId))
    return `${task.title} is not Ready: a page is signed off once its turn has ended`;
  return null;
}

/** The open holds of other pages that the page needs before it can land. */
function othersNeeded(db: DbReader, passId: PassId, taskId: TaskId): PassHoldDto[] {
  return sharedNeeded(db, passId, taskId).openHolds.filter((h) => h.taskId !== taskId);
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Opens the page's Ready item again when the Sign Off its answer closed did not land, so the page is
 * Ready again and the builder can sign it off or send it a message. Only while the run still waits on
 * that item, closed by its Sign Off.
 */
function reopenReady(ctx: WriteContext, ws: WorkstreamId): void {
  const row = getWorkstreamRow(ctx.tx, ws);
  if (row.state !== S.WaitingHuman || row.nextAction.kind !== 'pass_review') return;
  const item = getInboxItem(ctx.tx, row.nextAction.inboxId);
  if (
    item.kind === InboxKind.Check &&
    item.state === InboxState.Resolved &&
    item.answer?.choice === PASS_SIGN_OFF_CHOICE
  )
    updateInboxItem(ctx, item.id, { state: InboxState.Open, answer: null });
}

/**
 * Ends every sign-off waiting in the pass, in the caller's write (a close takes them over): each
 * page's Ready item opens again, so a page the close does not sign off is Ready as it was.
 */
export function endSignOffWaits(ctx: WriteContext, passId: PassId): void {
  for (const wait of listSignOffWaits(ctx.tx, passId)) {
    deleteSignOffWait(ctx, wait.taskId);
    const ws = getTask(ctx.tx, wait.taskId).workstreamId;
    if (ws !== null) reopenReady(ctx, ws);
  }
}

/**
 * Whether a builder message waits for the page's next turn: one no turn has taken, as the runner's
 * `untakenMessages` reads them (the runner imports this module, so it is read here).
 */
function messageWaits(db: DbReader, taskId: TaskId): boolean {
  return listTaskThreadRows(db, taskId).some(
    (m) =>
      m.author === TaskMessageAuthor.Builder &&
      m.kind === TaskMessageKind.Message &&
      m.deliveredAt === null,
  );
}

/** A sign-off's job failed: the thread says why, and the page is Ready again. */
function signOffFailed(deps: SignOffDeps, taskId: TaskId, error: unknown): void {
  deps.logger.warn({ taskId, err: errorText(error) }, 'sign-off failed');
  deps.state.write((ctx) => {
    deleteSignOffWait(ctx, taskId);
    insertSystemNotice(ctx, taskId, `Not signed off: ${errorText(error)}.`);
    const ws = getTask(ctx.tx, taskId).workstreamId;
    if (ws !== null) reopenReady(ctx, ws);
  });
}

/**
 * Starts the builder's Sign Off on a Ready page as a job under the project's delivery key, and
 * answers what it will do: land now, or wait for another page's turn that holds a shared change the
 * page needs. A page already waiting answers its wait and starts nothing more. The caller has asked
 * `signOffRefusal` first.
 */
export function startSignOff(deps: SignOffDeps, taskId: TaskId): PassSignOffDto {
  const db = deps.state.db;
  const task = getTask(db, taskId);
  const waitingFor = (holder: TaskId): PassSignOffDto => ({
    taskId,
    state: 'waiting',
    waitsFor: { taskId: holder, title: getTask(db, holder).title },
  });
  const wait = listSignOffWaits(db).find((w) => w.taskId === taskId);
  if (wait) return waitingFor(wait.waitsForTaskId);
  if (task.passId == null) throw new ConflictError(`${task.title} is in no pass`);
  // The page reads Signing off, and a second Sign Off is refused, until this one lands or does not.
  const ws = task.workstreamId;
  if (ws !== null)
    deps.state.write((ctx) => {
      markSigningOff(ctx, ws);
    });
  signOff(deps, { taskId, from: SignOffFrom.Page }).catch((error: unknown) => {
    signOffFailed(deps, taskId, error);
  });
  const holder = othersNeeded(db, task.passId, taskId)[0];
  return holder === undefined
    ? { taskId, state: 'signing_off', waitsFor: null }
    : waitingFor(holder.taskId);
}

/**
 * The builder's Sign Off on a page (`POST /passes/:passId/tasks/:taskId/sign-off`): refused with a
 * ConflictError (409) by `signOffRefusal`, else started (`startSignOff`).
 */
export function askSignOff(deps: SignOffDeps, passId: PassId, taskId: TaskId): PassSignOffDto {
  // A page already waiting answers its wait: its Ready item is closed by the Sign Off that waits.
  if (listSignOffWaits(deps.state.db, passId).some((w) => w.taskId === taskId))
    return startSignOff(deps, taskId);
  refuseBeforeReady(deps.state.db, getPass(deps.state.db, passId));
  const refused = signOffRefusal(deps.state.db, passId, taskId);
  if (refused !== null) throw new ConflictError(refused);
  return startSignOff(deps, taskId);
}

/**
 * Cancels the page's waiting sign-off (`DELETE .../sign-off`), the page Ready again; refused when it
 * is not waiting.
 */
export function cancelSignOffWait(deps: PassWorkDeps, passId: PassId, taskId: TaskId): void {
  deps.state.write((ctx) => {
    const task = getTask(ctx.tx, taskId);
    const wait = listSignOffWaits(ctx.tx, passId).find((w) => w.taskId === taskId);
    if (!wait || !deleteSignOffWait(ctx, taskId))
      throw new ConflictError(`${task.title} has no sign-off waiting`);
    insertSystemNotice(ctx, taskId, 'Sign-off cancelled while it waited.');
    if (task.workstreamId !== null) reopenReady(ctx, task.workstreamId);
  });
}

/**
 * Whether a sign-off may rename the page's task: it has the name its pass gave it, or the one its
 * last sign-off to name it wrote. Any other name is the builder's own.
 */
function renamable(db: DbReader, task: TaskDto): boolean {
  return (
    hasPageTaskTitle(getProject(db, task.projectId), task) ||
    lastSignOffTitle(db, task.projectId, task.id) === task.title
  );
}

/**
 * What the page's sign-off changes and what was said about it, for its description; null when it
 * changes nothing: no page file to land and no shared change of its own.
 */
async function pageChange(
  deps: SignOffDeps,
  pass: PassDto,
  task: TaskDto,
): Promise<PageChange | null> {
  const db = deps.state.db;
  const repo = passCheckout(db, pass);
  const kept = await readKeptRef(deps.git, repo, passKeptRef(pass.id, task.id));
  const tip = await deps.git.commitAt(repo, passBranch(db, pass));
  const project = getProject(db, pass.projectId);
  const paths =
    kept === null
      ? []
      : (await deps.git.filesChangedBetween(repo, tip, kept)).filter(
          pageMatcher(db, project, task, pass.id),
        );
  const landed = getPassProgress(db, pass.id).sharedLanded;
  const shared = listSharedChanges(db, pass.id)
    // A change the builder dropped, and the row that dropped it, are no part of the page.
    .filter(
      (c) => c.taskId === task.id && c.seq > landed && c.dropOf === null && c.droppedBy === null,
    )
    .flatMap((c) => c.paths);
  if (paths.length === 0 && shared.length === 0) return null;
  const patch =
    kept === null || paths.length === 0
      ? ''
      : (await deps.git.diffSince(repo, tip, kept, DESCRIBE_DIFF_BYTES, { only: paths })).diff;
  const thread = listTaskThreadRows(db, task.id);
  const said = (author: TaskMessageAuthor, kind: TaskMessageKind): string[] =>
    thread.filter((m) => m.author === author && m.kind === kind).map((m) => m.body);
  const area = project.areas.find((a) => a.role === AreaRole.Page && task.areas.includes(a.name));
  return {
    page: area === undefined ? task.title : pageLabel(area),
    // What an agent wrote on the page is no ask of the builder's.
    asks: said(TaskMessageAuthor.Builder, TaskMessageKind.Message).filter((m) => !isFromAgent(m)),
    replies: said(TaskMessageAuthor.Agent, TaskMessageKind.Reply),
    files: [...paths, ...shared],
    diff: patch,
  };
}

/**
 * The commit message of a page's sign-off (spec §9.2, call 10): its description's headline, or the
 * task's title where the builder named it or nothing described it, then what changed.
 */
function signOffMessage(db: DbReader, taskId: TaskId, described: PageDescription | null): string {
  const task = getTask(db, taskId);
  const subject = described !== null && renamable(db, task) ? described.headline : task.title;
  const body = described?.body ?? '';
  return `${subject}\n\n${body === '' ? '' : `${body}\n\n`}10db-task: ${taskId}\n`;
}

/** The subject of `sha`: what a page commit was titled, also one a run before a restart made. */
async function subjectOf(git: Git, repo: string, sha: string): Promise<string | null> {
  const [commit] = await git.commitMessagesSince(repo, `${sha}^`, sha);
  return commit?.message.split('\n')[0]?.trim() ?? null;
}

const fileCount = (n: number): string => `${String(n)} file${n === 1 ? '' : 's'}`;
const quoted = (paths: readonly string[]): string => paths.map((p) => `\`${p}\``).join(', ');

/**
 * Step 5 of a sign-off, in one write: the page's `check` item resolved, its last turn answered, its
 * wait row gone, the run moved to DONE by `signOffPath` (which releases the page), the thread lines
 * and `pass.page_signed_off`. Refused, writing nothing, for a run no sign-off can follow.
 */
export function finishSignOff(
  ctx: WriteContext,
  input: {
    readonly passId: PassId;
    readonly taskId: TaskId;
    readonly workstreamId: WorkstreamId;
    readonly landedSha: string | null;
    readonly files: readonly string[];
    readonly shared: readonly LandedShared[];
    readonly indexStale: boolean;
    /** The title the sign-off gives the task, which the caller writes. */
    readonly newTitle?: string;
  },
): void {
  const row = getWorkstreamRow(ctx.tx, input.workstreamId);
  const path = signOffPath(row);
  if (path === null)
    throw new ConflictError(
      `${getTask(ctx.tx, input.taskId).title} is ${row.state.toLowerCase()}: it cannot be signed off now`,
    );
  if (row.nextAction.kind === 'pass_review') {
    const item = getInboxItem(ctx.tx, row.nextAction.inboxId);
    if (item.state === InboxState.Open)
      updateInboxItem(ctx, item.id, {
        state: InboxState.Resolved,
        ...(item.kind === InboxKind.Check
          ? { answer: { choice: PASS_SIGN_OFF_CHOICE, answerer: Answerer.Builder } }
          : {}),
      });
  }
  const turn = latestPassTurn(ctx.tx, input.taskId);
  if (turn?.endedAt != null) markPassTurnAnswered(ctx, turn.id);
  deleteSignOffWait(ctx, input.taskId);
  for (const to of path)
    transitionWorkstream(ctx, input.workstreamId, {
      to,
      fence: null,
      ...(to === S.Done ? { patch: { currentSessionId: null } } : {}),
      reason: 'the builder signed off the page',
    });
  if (path.length > 0) {
    setTaskStatus(ctx, input.taskId, 'done');
    // The task's card for an earlier run's failure has nothing left to ask.
    withdrawFailedCard(ctx, {
      id: input.workstreamId,
      taskId: input.taskId,
      projectId: getTask(ctx.tx, input.taskId).projectId,
    });
    releaseClaims(ctx, input.workstreamId);
    clearLease(ctx, input.workstreamId);
  }
  const title = getTask(ctx.tx, input.taskId).title;
  // A change an earlier page made while it is still open landed early: its thread says with what.
  for (const landed of input.shared) {
    if (landed.landedSha === null) continue;
    const change = getSharedChange(ctx.tx, input.passId, landed.seq);
    if (change.taskId === input.taskId) continue;
    const owner = getTask(ctx.tx, change.taskId);
    if (
      owner.workstreamId !== null &&
      getWorkstreamRow(ctx.tx, owner.workstreamId).state === S.Done
    )
      continue;
    insertSystemNotice(
      ctx,
      change.taskId,
      `Landed ${owner.title}'s change to ${quoted(change.paths)} with ${title}, which builds on it.`,
    );
  }
  insertSystemNotice(
    ctx,
    input.taskId,
    input.landedSha === null
      ? 'Signed off · nothing to land'
      : `Signed off · landed as \`${input.landedSha.slice(0, 7)}\` · ${fileCount(input.files.length)}`,
  );
  if (input.indexStale)
    insertSystemNotice(
      ctx,
      input.taskId,
      "Another git held Your folder's index as the page landed, so `git status` may show its files as changed until that git is done. Don't commit them by hand: they are on the pass's branch.",
    );
  ctx.emit({
    type: EventType.PassPageSignedOff,
    entityType: 'pass',
    entityId: input.passId,
    data: {
      passId: input.passId,
      taskId: input.taskId,
      landedSha: input.landedSha,
      files: [...input.files],
      sharedLanded: input.shared.filter((s) => s.landedSha !== null).map((s) => s.seq),
      ...(input.newTitle === undefined ? {} : { title: input.newTitle }),
    },
  });
}

/**
 * A sign-off's steps (spec §9.2) for a caller already holding the project's delivery key: a close,
 * or the job `signOff` runs. Each run checks the pass and the page again and reruns step 0, so a job
 * queued behind others, re-enqueued after a wait, or rerun after a restart acts on the rows as they
 * are. 0 stops the page's session and keeps what its turn left; a hold the page needs that another
 * page's turn holds makes it wait (a row, and the job ends), except in a close, whose turns have all
 * stopped, which keeps it. Then 1 folds the builder's hand edits; 2 lands the shared changes the page
 * needs, in chain order; 3 lands the page's files as one commit; 4 the folder's index follows; 5 one
 * write ends the run while the pass is still as the sign-off found it. Every commit has its own
 * operation id (the page's, from the kept commit it lands), so a rerun makes only what is missing.
 */
export async function signOffSteps(
  deps: SignOffDeps,
  input: SignOffInput,
): Promise<SignOffOutcome> {
  const db = deps.state.db;
  const task = getTask(db, input.taskId);
  const pass = task.passId == null ? undefined : passHoldingTask(db, task);
  const ws = task.workstreamId;
  const notNow = (reason: string): SignOffOutcome => {
    if (input.from === SignOffFrom.Close) throw new ConflictError(reason);
    deps.state.write((ctx) => {
      deleteSignOffWait(ctx, task.id);
      insertSystemNotice(ctx, task.id, `Not signed off: ${reason}.`);
      if (ws !== null) reopenReady(ctx, ws);
    });
    return { kind: 'not_now', reason };
  };
  if (pass === undefined || ws === null) return notNow(`${task.title} is in no pass`);
  // Whatever ended a wait (Cancel Commit, a message, a close) has said so: nothing more is written.
  const noLongerWaits: SignOffOutcome = { kind: 'not_now', reason: 'the sign-off no longer waits' };
  const waitEnded = (): boolean =>
    input.from === SignOffFrom.Wait && !listSignOffWaits(db).some((w) => w.taskId === task.id);
  if (waitEnded()) return noLongerWaits;
  const wanted = input.from === SignOffFrom.Close ? PassState.Closing : PassState.Open;
  if (pass.state !== wanted) return notNow(`the pass is ${pass.state.toLowerCase()}`);
  if (getWorkstreamRow(db, ws).state === S.Done)
    return { kind: 'signed_off', landedSha: null, files: [], sharedLanded: [] };
  if (input.from !== SignOffFrom.Close && !isReady(db, ws, true))
    return notNow('the page is no longer Ready');

  // Step 0: the page's session ends, and what its turn left is kept, its own holds with it.
  await deps.stopLane(ws);
  await closeHoldsOf(deps, ws);
  // A message that came as the session stopped starts the page's next turn: nothing lands.
  if (input.from !== SignOffFrom.Close && (!isReady(db, ws, true) || messageWaits(db, task.id)))
    return notNow('the page took a message as its session stopped');
  if (waitEnded()) return noLongerWaits;
  const others = othersNeeded(db, pass.id, task.id);
  if (others.length > 0 && input.from !== SignOffFrom.Close) {
    const hold = others[0];
    if (hold === undefined) throw new ConflictError('No hold to wait for');
    deps.state.write((ctx) => {
      const wait = listSignOffWaits(ctx.tx, pass.id).find((w) => w.taskId === task.id);
      if (wait?.waitsFor === hold.claimId) return;
      deleteSignOffWait(ctx, task.id);
      insertSignOffWait(ctx, { taskId: task.id, passId: pass.id, waitsFor: hold.claimId });
    });
    return { kind: 'waiting', waitsFor: hold };
  }
  // A close stopped every turn: a hold still open is kept now, so its change can land, or let go
  // when it cannot be kept.
  for (const hold of others) await keepOrLetGo(deps, hold.claimId);
  const run = getWorkstreamRow(db, ws);
  if (signOffPath(run) === null)
    throw new ConflictError(
      `${task.title} is ${run.state.toLowerCase()}: it cannot be signed off now`,
    );

  // Steps 1 to 4, in order: the hand edits, the chain's prefix, then the page's own commit.
  await foldHandEdits(deps, { workstreamId: ws });
  // What changed is described before anything lands, since the commit is titled with it.
  const change = await pageChange(deps, pass, getTask(db, task.id));
  const described = change === null ? null : await deps.describePage(pass.projectId, change);
  // The model takes a while: an edit by hand made meanwhile is landed too.
  if (change !== null) await foldHandEdits(deps, { workstreamId: ws });
  // A wait ends here, in one write, so Cancel Commit is either heeded or no longer offered.
  if (
    input.from === SignOffFrom.Wait &&
    !deps.state.write((ctx) => deleteSignOffWait(ctx, task.id))
  )
    return noLongerWaits;
  // A message or an Abandon that came meanwhile still lands nothing.
  const now = getPass(db, pass.id).state;
  if (now !== wanted) return notNow(`the pass is ${now.toLowerCase()}`);
  if (input.from !== SignOffFrom.Close && (!isReady(db, ws, true) || messageWaits(db, task.id)))
    return notNow('the page took a message as it was signing off');
  const shared = await landSharedChanges(deps, {
    passId: pass.id,
    upTo: sharedNeeded(db, pass.id, task.id).upTo,
  });
  const repo = passCheckout(db, pass);
  const branch = passBranch(db, pass);
  const kept = await readKeptRef(deps.git, repo, passKeptRef(pass.id, task.id));
  let landedSha: string | null = null;
  let files: readonly string[] = [];
  let indexStale = false;
  if (kept !== null) {
    const tip = await deps.git.commitAt(repo, branch);
    const mine = pageMatcher(db, getProject(db, pass.projectId), getTask(db, task.id), pass.id);
    const paths = (await deps.git.filesChangedBetween(repo, tip, kept)).filter(mine);
    const landed = await landOnBranch(deps.git, {
      repo,
      branch,
      from: kept,
      paths,
      message: signOffMessage(db, task.id, described),
      // The kept commit counts the sign-offs: a rerun after a crash finds its own commit, while a
      // sign-off after the next turn (a landing whose run did not end) lands that turn's files.
      opId: `pass:${pass.id}:sign-off:${ws}:${kept}`,
    });
    landedSha = landed.sha;
    indexStale = landed.indexStale;
    if (landed.sha !== null)
      files = await deps.git.filesChangedBetween(repo, `${landed.sha}^`, landed.sha);
  }

  const at = landedSha;
  // The page's name is its commit's subject, or the headline when it landed only shared changes.
  const name = at === null ? (described?.headline ?? null) : await subjectOf(deps.git, repo, at);
  const refused = deps.state.write((ctx): string | null => {
    // The pass is read again in this write: an Abandon that took it over as the page landed ends
    // no run, and a close's Sign Off Now stops there.
    const now = getPass(ctx.tx, pass.id).state;
    if (now !== wanted) {
      const reason = `the pass is ${now.toLowerCase()}`;
      if (input.from === SignOffFrom.Close) throw new ConflictError(`Not signed off: ${reason}`);
      deleteSignOffWait(ctx, task.id);
      insertSystemNotice(ctx, task.id, `Not signed off: ${reason}.`);
      reopenReady(ctx, ws);
      return reason;
    }
    // A message to the page as it landed reopens it, as one after its sign-off would (spec §9.2):
    // its commits stay on the branch, and the next sign-off lands what the turn adds.
    if (
      input.from !== SignOffFrom.Close &&
      (!isReady(ctx.tx, ws, true) || messageWaits(ctx.tx, task.id))
    ) {
      const landedAs =
        at === null ? '' : ` Its files are on the pass's branch as \`${at.slice(0, 7)}\`.`;
      const reason = 'the page took a message as it landed';
      deleteSignOffWait(ctx, task.id);
      insertSystemNotice(
        ctx,
        task.id,
        `Not signed off: ${reason}.${landedAs} Sign it off again once its turn is done.`,
      );
      reopenReady(ctx, ws);
      return reason;
    }
    // A name the builder gave the task, before or during the sign-off, is kept.
    const signed = getTask(ctx.tx, task.id);
    const title = Title.safeParse(name);
    const newTitle =
      title.success && title.data !== signed.title && renamable(ctx.tx, signed)
        ? title.data
        : undefined;
    finishSignOff(ctx, {
      passId: pass.id,
      taskId: task.id,
      workstreamId: ws,
      landedSha: at,
      files,
      shared,
      indexStale,
      ...(newTitle === undefined ? {} : { newTitle }),
    });
    if (newTitle !== undefined) patchTask(ctx, task.id, { title: newTitle });
    return null;
  });
  // A branch the sign-off moved, its own commit or a shared change, is pushed to the pass's open pull
  // request whatever became of the sign-off; a close pushes its own.
  if (input.from !== SignOffFrom.Close && (at !== null || shared.some((s) => s.landedSha !== null)))
    deps.committed(pass.id);
  if (refused !== null) return { kind: 'not_now', reason: refused };
  // A question the stopped turn left open is about work that is done now.
  deps.inbox.cancelForWorkstream(ws);
  return {
    kind: 'signed_off',
    landedSha,
    files,
    sharedLanded: shared.filter((s) => s.landedSha !== null).map((s) => s.seq),
  };
}

/** Signs a page off as a job under the project's delivery key, as a take-out runs. */
export function signOff(deps: SignOffDeps, input: SignOffInput): Promise<SignOffOutcome> {
  const task = getTask(deps.state.db, input.taskId);
  return new Promise<SignOffOutcome>((resolve, reject) => {
    deps.jobs.run(
      jobKey({ projectId: task.projectId, worktreePath: null }, JobQueue.Cut),
      async () => {
        try {
          resolve(await signOffSteps(deps, input));
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      },
    );
  });
}

/**
 * Queues again every sign-off that waits on a hold now closed (spec §9.2, §12). With no pass named
 * (start-up), also each sign-off a restart cut short in flight, its page still reading Signing off.
 */
export function resumeSignOffWaits(deps: SignOffDeps, passId?: PassId): void {
  const db = deps.state.db;
  const waits = listSignOffWaits(db, passId);
  for (const wait of waits) {
    const pass = getPass(db, wait.passId);
    if (pass.state !== PassState.Open) continue;
    signOff(deps, { taskId: wait.taskId, from: SignOffFrom.Wait }).catch((error: unknown) => {
      signOffFailed(deps, wait.taskId, error);
    });
  }
  if (passId !== undefined) return;
  for (const pass of listPassesIn(db, PassState.Open))
    for (const task of listPassTasks(db, pass.id)) {
      const ws = task.workstreamId;
      if (ws === null || waits.some((w) => w.taskId === task.id) || !signingOff(db, ws)) continue;
      signOff(deps, { taskId: task.id, from: SignOffFrom.Page }).catch((error: unknown) => {
        signOffFailed(deps, task.id, error);
      });
    }
}

/**
 * Goes on with a waiting sign-off once the hold it waits for closes: a closed hold appends
 * `pass.changed` naming it. Returns the function that ends the subscription.
 */
export function subscribeSignOffWaits(bus: EventBus, deps: SignOffDeps): () => void {
  return bus.subscribe((event) => {
    if (event.type !== EventType.PassChanged || event.data['closed'] !== 1) return;
    const waits = listSignOffWaits(deps.state.db).filter((w) => w.passId === event.entityId);
    if (waits.length === 0) return;
    const passId = waits[0]?.passId;
    if (passId !== undefined) resumeSignOffWaits(deps, passId);
  });
}
