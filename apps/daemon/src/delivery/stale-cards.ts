import {
  AcceptanceDetail,
  AcceptanceVerdict,
  BatchState,
  InboxKind,
  InboxState,
  isFailedRunTitle,
  NotFoundError,
  PullRequestState,
  TaskStatus,
  type BatchDto,
  type InboxItemDto,
  type ProjectId,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  findTaskCarryingCriteria,
  getBatch,
  getTask,
  getWorkstreamRow,
  listInbox,
  type DbReader,
} from '@10db/db';
import {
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
 * Closes every open card that waits on a batch (a failed run's) once the batch is over: its pull request
 * merged, or it was closed or abandoned. Returns how many it closed.
 */
export function resolveOverBatchCards(db: DbReader, inbox: InboxService): number {
  return resolveStaleCards(db, inbox, null, (when) => {
    if (when.event !== 'batch_over') return null;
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

/** Whether a task is still wanted: open or done, not cancelled. */
const standing = (status: TaskStatus): boolean =>
  status === TaskStatus.Open || status === TaskStatus.Done;

/**
 * Why the card's open findings are already someone's work, or null. A "couldn't confirm" card is covered
 * when its run shipped at the review limit and filed its findings as a task that still stands (the link the
 * run's own step records), or when another standing task of the project carries every criterion the card
 * lists. A "findings repeat" card is covered when another standing task carries the criterion for each of
 * its findings. Only exact criterion text counts, so a task that merely resembles the work covers nothing.
 */
/** The reason when another standing task carries every one of `criteria`, else null. */
function namedBy(
  db: DbReader,
  projectId: ProjectId,
  except: TaskId,
  criteria: readonly string[],
  reason: string,
): string | null {
  const title = findTaskCarryingCriteria(db, projectId, except, criteria);
  return title === null ? null : `${reason}: "${title}"`;
}

function coveredBy(db: DbReader, item: InboxItemDto): string | null {
  const target = item.targets[0];
  if (item.kind === InboxKind.Acceptance) {
    const detail = AcceptanceDetail.safeParse(item.detail).data;
    if (detail === undefined || detail.tryIt || target === undefined) return null;
    const row = getWorkstreamRow(db, target.workstreamId);
    const filed = row.steps.find((s) => s.shippedAtLimit)?.shippedAtLimit;
    if (filed !== undefined && standing(getTask(db, filed.followUpTaskId).status))
      return `Its review findings are filed as "${filed.followUpTitle}"`;
    const open = detail.criteria
      .filter((c) => c.verdict !== AcceptanceVerdict.Met)
      .map((c) => c.criterion);
    return open.length === 0
      ? null
      : namedBy(db, item.projectId, row.taskId, open, 'Another task already asks for it');
  }
  const repeat = RepeatFindingsDetail.safeParse(item.detail?.[REPEAT_FINDINGS_DETAIL]).data;
  if (repeat === undefined || target === undefined || repeat.criteria.length === 0) return null;
  const own = getWorkstreamRow(db, target.workstreamId).taskId;
  return namedBy(db, item.projectId, own, repeat.criteria, 'Another task already fixes these');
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
 * Closes the open failed-run card of every task a later run finished. `markDone` withdraws it when the
 * run ends; this catches a card raised after that or left by an earlier daemon. Returns how many it closed.
 */
export function resolveFinishedFailedCards(
  db: DbReader,
  inbox: Pick<InboxService, 'resolve'>,
): number {
  let closed = 0;
  for (const item of listInbox(db, { states: [InboxState.Open] })) {
    if (item.kind !== InboxKind.Flag || !isFailedRunTitle(item.title)) continue;
    const finished = item.targets.some((t) => {
      try {
        const { taskId } = getWorkstreamRow(db, t.workstreamId);
        return getTask(db, taskId).status === TaskStatus.Done;
      } catch (error) {
        if (error instanceof NotFoundError) return false;
        throw error;
      }
    });
    if (!finished) continue;
    inbox.resolve(item.id, 'A later run of the task finished');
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
