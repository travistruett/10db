import {
  AcceptanceDetail,
  ASSUMED_OPTION_DETAIL,
  AcceptanceVerdict,
  BatchState,
  InboxKind,
  InboxState,
  NotFoundError,
  PullRequestState,
  TaskStatus,
  WorkstreamState,
  type BatchDto,
  type InboxItemDto,
  type InboxItemId,
  type ProjectId,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  findTaskCarryingCriteria,
  getBatch,
  getInboxItem,
  getTask,
  getWorkstreamRow,
  listInbox,
  listOpenByFoldKeyPrefix,
  type DbReader,
} from '@10db/db';
import {
  FAILED_CARD_KEY_PREFIX,
  failedCardTaskId,
  READ_CARD_PREFIXES,
  REPEAT_FINDINGS_DETAIL,
  RepeatFindingsDetail,
  resolveStaleCards,
  type InboxService,
} from '../inbox';

/**
 * Whether the task has a run made at or after `since`: it started after the card that reported it
 * not started was raised.
 */
function startedSince(db: DbReader, taskId: TaskId, since: string): boolean {
  const { workstreamId } = getTask(db, taskId);
  return workstreamId !== null && getWorkstreamRow(db, workstreamId).createdAt >= since;
}

/**
 * Closes the project's open cards that report a refused start once every task they name has started
 * since: `started` are the tasks whose start just succeeded. A card that also names a task that has
 * not started stays open.
 */
export function resolveStartCards(
  db: DbReader,
  inbox: InboxService,
  projectId: ProjectId,
  started: Iterable<TaskId>,
): void {
  const now = new Set(started);
  resolveStaleCards(db, inbox, projectId, (when, item) => {
    if (when.event !== 'tasks_started' || !when.taskIds.some((id) => now.has(id))) return null;
    const settled = when.taskIds.every((id) => now.has(id) || startedSince(db, id, item.createdAt));
    if (!settled) return null;
    const titles = when.taskIds.map((id) => getTask(db, id).title);
    return `${titles.join(', ')} started`;
  });
}

/** Why a batch is over, or null while it is not: its pull request merged, or it was closed or abandoned. */
function overBecause(batch: BatchDto): string | null {
  if (batch.pr?.state === PullRequestState.Merged)
    return `Its pull request merged (${batch.title})`;
  if (batch.state === BatchState.Closed || batch.state === BatchState.Abandoned)
    return `"${batch.title}" is ${batch.state === BatchState.Closed ? 'closed' : 'gone'}`;
  return null;
}

/**
 * Closes every open card that waits on a batch (a failed run's, a wrong-branch one, a not-shipped one) once
 * the batch is over: its pull request merged, or it was closed or abandoned. A failed batch is not over, so
 * its not-shipped card stays. Returns how many it closed.
 */
export function resolveOverBatchCards(db: DbReader, inbox: InboxService): number {
  return resolveStaleCards(db, inbox, null, (when) => {
    if (
      when.event !== 'batch_over' &&
      when.event !== 'branch_ready' &&
      when.event !== 'batch_shipped'
    )
      return null;
    try {
      return overBecause(getBatch(db, when.batchId));
    } catch (error) {
      if (error instanceof NotFoundError) return 'The work no longer exists';
      throw error;
    }
  });
}

/** How long after its batch shipped a task's review card (acceptance or watchpoint) stays open. */
export const SHIPPED_REVIEW_CARD_AGE_MS = 24 * 60 * 60_000;

/**
 * Whether the run's batch shipped at least `SHIPPED_REVIEW_CARD_AGE_MS` before `nowMs` and its change is out:
 * its pull request merged, or it had none and nothing held it. A batch whose pull request is open,
 * closed or unread still has something the card may decide.
 */
function shippedLongAgo(db: DbReader, workstreamId: WorkstreamId, nowMs: number): BatchDto | null {
  try {
    const { batchId } = getWorkstreamRow(db, workstreamId);
    if (batchId === null) return null;
    const batch = getBatch(db, batchId);
    if (batch.state !== BatchState.Shipped) return null;
    if (nowMs - Date.parse(batch.updatedAt) < SHIPPED_REVIEW_CARD_AGE_MS) return null;
    return batch.pr === null || batch.pr.state === PullRequestState.Merged ? batch : null;
  } catch (error) {
    // A run or batch no longer stored leaves nothing to compare.
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}

/**
 * Moves every open acceptance and watchpoint card of a task whose batch shipped more than a day ago to
 * Resolved, with the reason, so it leaves Open and stays findable. A card held on a pull request that has
 * not merged stays. Returns how many it closed.
 */
export function resolveShippedReviewCards(
  db: DbReader,
  inbox: Pick<InboxService, 'resolve'>,
  nowMs: number,
): number {
  let closed = 0;
  for (const item of listInbox(db, { states: [InboxState.Open] })) {
    if (item.kind !== InboxKind.Acceptance && item.kind !== InboxKind.Watchpoint) continue;
    // A card asking the builder to try the change is raised after it landed, and stays until they answer.
    if (AcceptanceDetail.safeParse(item.detail).data?.tryIt === true) continue;
    if (item.targets.length === 0) continue;
    const batches = item.targets.map((t) => shippedLongAgo(db, t.workstreamId, nowMs));
    const first = batches[0];
    if (first === null || first === undefined || batches.some((b) => b === null)) continue;
    inbox.resolve(item.id, `"${first.title}" shipped more than a day ago`);
    closed += 1;
  }
  return closed;
}

/** The reason when a later task carries every one of `criteria`, else null. */
function namedBy(
  db: DbReader,
  item: InboxItemDto,
  except: TaskId,
  criteria: readonly string[],
  reason: string,
): string | null {
  const title = findTaskCarryingCriteria(db, item.projectId, except, item.createdAt, criteria);
  return title === null ? null : `${reason}: "${title}"`;
}

/**
 * Why the card's open findings are already someone's work, or null. A "couldn't confirm" card is covered
 * when one task made after it carries every criterion the card lists; a "findings repeat" card, when one
 * made after it carries the criterion for each of its findings. Only exact criterion text counts, so a
 * task that merely resembles the work covers nothing, and a follow-up that names the review's findings
 * rather than the card's criteria never closes an unproven criterion: only the builder decides that.
 */
function coveredBy(db: DbReader, item: InboxItemDto): string | null {
  const target = item.targets[0];
  if (item.kind === InboxKind.Acceptance) {
    const detail = AcceptanceDetail.safeParse(item.detail).data;
    if (detail === undefined || detail.tryIt || target === undefined) return null;
    const open = detail.criteria
      .filter((c) => c.verdict !== AcceptanceVerdict.Met)
      .map((c) => c.criterion);
    if (open.length === 0) return null;
    const { taskId } = getWorkstreamRow(db, target.workstreamId);
    return namedBy(db, item, taskId, open, 'A later task already asks for it');
  }
  const repeat = RepeatFindingsDetail.safeParse(item.detail?.[REPEAT_FINDINGS_DETAIL]).data;
  if (repeat === undefined || target === undefined || repeat.criteria.length === 0) return null;
  const { taskId } = getWorkstreamRow(db, target.workstreamId);
  return namedBy(db, item, taskId, repeat.criteria, 'A later task already fixes these');
}

/**
 * Closes every open "couldn't confirm" and "findings repeat" card whose findings a later task already
 * carries (`coveredBy`), so the builder is not asked about work that is filed. Returns how many it closed.
 */
export function resolveCoveredFindingCards(
  db: DbReader,
  inbox: Pick<InboxService, 'resolve'>,
): number {
  let closed = 0;
  for (const item of listInbox(db, { states: [InboxState.Open] })) {
    const repeat = item.detail?.[REPEAT_FINDINGS_DETAIL] !== undefined;
    if (item.kind !== InboxKind.Acceptance && !(item.kind === InboxKind.Flag && repeat)) continue;
    let why: string | null;
    try {
      why = coveredBy(db, item);
    } catch (error) {
      if (error instanceof NotFoundError) continue;
      throw error;
    }
    if (why === null) continue;
    inbox.resolve(item.id, why);
    closed += 1;
  }
  return closed;
}

/**
 * Closes the open failure card of every task that is done or closed. `markDone` withdraws it when the
 * run ends; this catches a card raised after that, left by an earlier daemon, or outlived by a task closed
 * without a run finishing. Returns how many it closed.
 */
export function resolveFinishedFailedCards(
  db: DbReader,
  inbox: Pick<InboxService, 'resolve'>,
): number {
  let closed = 0;
  for (const item of listOpenByFoldKeyPrefix(db, FAILED_CARD_KEY_PREFIX)) {
    const taskId = failedCardTaskId(item.foldKey);
    if (taskId === null) continue;
    let status: TaskStatus;
    try {
      status = getTask(db, taskId).status;
    } catch (error) {
      if (error instanceof NotFoundError) continue;
      throw error;
    }
    switch (status) {
      case TaskStatus.Open:
        continue;
      case TaskStatus.Done:
        inbox.resolve(item.id, 'A later run of the task finished');
        break;
      case TaskStatus.Cancelled:
        inbox.resolve(item.id, 'The task was closed');
        break;
    }
    closed += 1;
  }
  return closed;
}

/**
 * Closes every open card that waits on the project's Migrate Command (migrations a landing brought in, a
 * failed migrate, no command declared) once the command has run cleanly: it applies everything pending.
 */
export function resolveMigrationCards(
  db: DbReader,
  inbox: Pick<InboxService, 'resolve'>,
  projectId: ProjectId,
  command: string,
): number {
  return resolveStaleCards(db, inbox, projectId, (when) =>
    when.event === 'migrate_ran' && when.projectId === projectId
      ? `"${command}" ran and applied the pending migrations`
      : null,
  );
}

/** Closes the batch's open "not shipped" cards: a later ship of the batch succeeded. */
export function resolveShipCards(db: DbReader, inbox: InboxService, batch: BatchDto): void {
  resolveStaleCards(db, inbox, batch.projectId, (when) =>
    when.event === 'batch_shipped' && when.batchId === batch.id ? `"${batch.title}" shipped` : null,
  );
}

/**
 * Closes the open failed-run card of every task that has a newer run than the one the card names: the
 * builder or 10db started the task again, so the failure is no longer the task's state and no card waits
 * on its batch to end. Returns how many it closed.
 */
export function resolveRerunFailedCards(
  db: DbReader,
  inbox: Pick<InboxService, 'resolve'>,
): number {
  let closed = 0;
  for (const { id, foldKey } of listOpenByFoldKeyPrefix(db, FAILED_CARD_KEY_PREFIX)) {
    if (failedCardTaskId(foldKey) === null) continue;
    const item = getInboxItem(db, id);
    const newer = item.targets.some((t) => {
      try {
        const run = getWorkstreamRow(db, t.workstreamId);
        const { workstreamId } = getTask(db, run.taskId);
        return (
          workstreamId !== null &&
          workstreamId !== run.id &&
          getWorkstreamRow(db, workstreamId).createdAt > run.createdAt
        );
      } catch (error) {
        if (error instanceof NotFoundError) return false;
        throw error;
      }
    });
    if (!newer) continue;
    inbox.resolve(item.id, 'The task has a newer run');
    closed += 1;
  }
  return closed;
}

/**
 * Closes every open question card whose lane went ahead on an option (`detail.assumedOption`) once the task
 * of its workstream is done or closed: the work it asked about has landed or is gone, and the builder
 * overrides by filing a task. A question with no assumed option holds a run and is never touched. Returns
 * how many it closed.
 */
export function resolveFinishedAssumptionCards(
  db: DbReader,
  inbox: Pick<InboxService, 'resolve'>,
): number {
  let closed = 0;
  for (const item of listInbox(db, { states: [InboxState.Open] })) {
    if (item.kind !== InboxKind.Question) continue;
    const assumed = item.detail?.[ASSUMED_OPTION_DETAIL];
    const target = item.targets[0];
    if (typeof assumed !== 'string' || target === undefined) continue;
    let status: TaskStatus;
    try {
      status = getTask(db, getWorkstreamRow(db, target.workstreamId).taskId).status;
    } catch (error) {
      if (error instanceof NotFoundError) continue;
      throw error;
    }
    switch (status) {
      case TaskStatus.Open:
        continue;
      case TaskStatus.Done:
        inbox.resolve(item.id, `Landed with "${assumed}"`);
        break;
      case TaskStatus.Cancelled:
        inbox.resolve(item.id, 'The task was closed');
        break;
    }
    closed += 1;
  }
  return closed;
}

/** Whether the run can use no answer any more: it is done or cancelled, or its task is. A failed one can be retried. */
function runFinished(db: DbReader, workstreamId: WorkstreamId): boolean {
  try {
    const run = getWorkstreamRow(db, workstreamId);
    return (
      run.state === WorkstreamState.Done ||
      run.state === WorkstreamState.Cancelled ||
      getTask(db, run.taskId).status !== TaskStatus.Open
    );
  } catch (error) {
    if (error instanceof NotFoundError) return true;
    throw error;
  }
}

/**
 * Closes every open Read card once each run that asked is finished: the work went on without the file, and a later run
 * that needs it asks again. A failed run whose task is open can be retried with the answer, so it keeps the card, and
 * so does a task held until the card is answered (`isHeld`). A chat's card names no run and is never touched.
 * Returns how many it closed.
 */
export function resolveFinishedReadCards(
  db: DbReader,
  inbox: Pick<InboxService, 'resolve'>,
  isHeld: (id: InboxItemId) => boolean,
): number {
  let closed = 0;
  for (const { id } of READ_CARD_PREFIXES.flatMap((prefix) =>
    listOpenByFoldKeyPrefix(db, prefix),
  )) {
    const { targets } = getInboxItem(db, id);
    if (targets.length === 0 || !targets.every((t) => runFinished(db, t.workstreamId))) continue;
    if (isHeld(id)) continue;
    inbox.resolve(id, 'The task that asked is finished');
    closed += 1;
  }
  return closed;
}

/** The fold-key prefixes of the cards an earlier 10db raised for checks a merged change left open. */
const OPEN_CHECK_PREFIXES = ['unproven:', 'unproven-measured:'] as const;

/** Closes the cards an earlier 10db raised for checks a merged change left open: the task shows them. */
export function closeOpenCheckCards(db: DbReader, inbox: Pick<InboxService, 'resolve'>): number {
  const cards = OPEN_CHECK_PREFIXES.flatMap((prefix) => listOpenByFoldKeyPrefix(db, prefix));
  for (const { id } of cards) inbox.resolve(id, 'The task shows the checks that are not met');
  return cards.length;
}
