import {
  BatchState,
  InboxKind,
  InboxState,
  PullRequestChecks,
  PullRequestState,
  WorkstreamState,
  type BatchDto,
  type BatchId,
  type FailingCheckDto,
  type TaskId,
} from '@10db/contracts';
import {
  clearBatchNotice,
  deleteAppSetting,
  findOpenByFoldKey,
  getAppSetting,
  getBatch,
  listWorkstreamPlaces,
  openItemsForWorkstream,
  setAppSetting,
  setBatchNotice,
  type DbReader,
  type WorkstreamPlace,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import { checksOfRuns } from '../github';
import { BATCH_CARD_DETAIL } from './batch-card';
import { prCardKey, prCards } from './cards';
import { ciFixesOf } from './ci-stop';
import { raiseIn, rewriteIn, withdrawIn } from './context';
import { NOTICE_KEY, repairNotice, waitingOnFixRecord, type Repair } from './notices';
import { findBatch } from './shared-ci-fix';

// Which of a pull request's failing checks an automatic correction already owns, and the checks card
// that asks the builder to repair the rest. Ownership is read from stored rows, so a restart keeps it,
// and anything that can't be shown to be at work owns nothing.

const Names = z.array(z.string());
/**
 * The jobs of this failing spell (`jobKey`): `asked` the builder was asked about, `held` wait for
 * their workflow run or its rerun.
 */
const Jobs = z.object({ asked: Names, held: Names });

const fixChecksKey = (fixId: BatchId): string => `ci_fix_checks.${fixId}`;
/** Present while the card still has something to tell: the checks of this failing spell it has told. */
const toldKey = (rootId: BatchId): string => `ci_checks_told.${rootId}`;
const jobsKey = (rootId: BatchId): string => `ci_checks_jobs.${rootId}`;

function readNames(db: DbReader, key: string): string[] | null {
  // Read from the database: parsed, as at every boundary.
  const stored = Names.safeParse(getAppSetting(db, key));
  return stored.success ? stored.data : null;
}

function readJobs(db: DbReader, rootId: BatchId): z.output<typeof Jobs> {
  // Read from the database: parsed, as at every boundary.
  const stored = Jobs.safeParse(getAppSetting(db, jobsKey(rootId)));
  return stored.success ? stored.data : { asked: [], held: [] };
}

/** A job by its name and workflow run: a re-run gives it a new job id, which its link ends in. */
const jobKey = (c: FailingCheckDto): string =>
  JSON.stringify([c.name, c.url?.replace(/\/job\/\d+$/, '') ?? null]);

/** Records the checks a CI fix batch was made for, in the write that makes it. */
export function recordFixChecks(w: WriteContext, fixId: BatchId, names: readonly string[]): void {
  setAppSetting(w, fixChecksKey(fixId), [...names]);
}

/**
 * Whether a queued run of the project's own work can't start: its account is paused, the day's ceiling
 * is reached, or it waits for a claim that no run at work will free.
 */
export type QueueStalled = (run: Pick<WorkstreamPlace, 'id' | 'projectId'>) => boolean;

function runWorking(db: DbReader, run: WorkstreamPlace, queueStalled: QueueStalled): boolean {
  switch (run.state) {
    case WorkstreamState.Queued:
      return !queueStalled(run);
    case WorkstreamState.Starting:
    case WorkstreamState.Running:
    case WorkstreamState.Verifying:
      return true;
    case WorkstreamState.Done:
      // A finished run whose work waits on the builder's answer ships nothing until then.
      return !openItemsForWorkstream(db, run.id).some(
        (item) =>
          item.state === InboxState.Open &&
          (item.kind === InboxKind.Review ||
            item.kind === InboxKind.Check ||
            item.kind === InboxKind.Acceptance ||
            item.detail?.[BATCH_CARD_DETAIL] !== undefined),
      );
    case WorkstreamState.Held:
    case WorkstreamState.WaitingHuman:
    case WorkstreamState.PausedLimit:
    case WorkstreamState.Failed:
    case WorkstreamState.Cancelled:
      return false;
  }
}

/** Whether the fix batch is still getting its work onto the pull request. */
function fixWorking(db: DbReader, fix: BatchDto, queueStalled: QueueStalled): boolean {
  if (
    fix.state !== BatchState.Cutting &&
    fix.state !== BatchState.Open &&
    fix.state !== BatchState.Shipping
  )
    return false;
  // A task's latest run says where its work stands; runs come oldest first.
  const latest = new Map<TaskId, WorkstreamPlace>(
    listWorkstreamPlaces(db, { batchId: fix.id }).map((run) => [run.taskId, run]),
  );
  return latest.size > 0 && [...latest.values()].every((run) => runWorking(db, run, queueStalled));
}

/**
 * The checks of the root's pull request on `head` that 10db is correcting now, each with what owns
 * it: a rerun it waits on (`rerun`), a CI fix of this very head, or another pull request's fix of the
 * same failure that this one waits to take from the base.
 */
export function repairsOf(input: {
  readonly db: DbReader;
  readonly root: BatchDto;
  readonly head: string | null;
  readonly rerun: ReadonlySet<string>;
  readonly queueStalled: QueueStalled;
  /** The landing line holds the pull request for its turn, which brings the base in. */
  readonly heldForTurn: boolean;
}): Map<string, Repair> {
  const { db, root, head, queueStalled } = input;
  const owned = new Map<string, Repair>();
  for (const name of input.rerun) owned.set(name, { kind: 'rerun' });
  for (const fix of ciFixesOf(db, root)) {
    if (head === null || fix.ciFixHead !== head || !fixWorking(db, fix, queueStalled)) continue;
    for (const name of readNames(db, fixChecksKey(fix.id)) ?? [])
      owned.set(name, { kind: 'fix', title: fix.title });
  }
  for (const wait of waitingOnFixRecord(getBatch(db, root.id).notices).waits) {
    const lead = findBatch(db, wait.lead);
    if (lead?.prUrl == null || lead.pr?.state === PullRequestState.Closed) continue;
    const coming =
      lead.pr?.state === PullRequestState.Merged
        ? // Asked into this pull request and not yet read, or the line's turn will bring it.
          wait.askedHead === head || (wait.askedHead === null && input.heldForTurn)
        : lead.ciStopped === null &&
          ciFixesOf(db, lead).some(
            (fix) =>
              (readNames(db, fixChecksKey(fix.id)) ?? []).includes(wait.check) &&
              (fixWorking(db, fix, queueStalled) ||
                // Pushed, and the lead's checks are running with it.
                (fix.state === BatchState.Shipped &&
                  lead.pr?.checks === PullRequestChecks.Pending)),
          );
    if (coming) owned.set(wait.check, { kind: 'shared', prUrl: lead.prUrl });
  }
  return owned;
}

/**
 * The checks a correction was made for on `head`, at work or not: a CI fix of this head, or a wait on
 * another pull request's. One that stopped is asked about at once, whatever its workflow run does.
 */
function repairStarted(db: DbReader, root: BatchDto, head: string | null): Set<string> {
  const fixed = ciFixesOf(db, root)
    .filter((fix) => fix.ciFixHead === head)
    .flatMap((fix) => readNames(db, fixChecksKey(fix.id)) ?? []);
  return new Set([...fixed, ...waitingOnFixRecord(root.notices).waits.map((wait) => wait.check)]);
}

/**
 * Marks a failing spell that has just begun, in the write that records it: `followChecksCard` asks
 * once the round's corrections have started, and a daemon stopped in between asks on its next read.
 */
export function beginChecksSpell(w: WriteContext, rootId: BatchId): void {
  setAppSetting(w, toldKey(rootId), []);
  deleteAppSetting(w, jobsKey(rootId));
}

/** Forgets the spell and takes its notice off; an ended pull request's fixes keep no record either. */
export function endChecksSpell(w: WriteContext, root: BatchDto, ended: boolean): void {
  deleteAppSetting(w, toldKey(root.id));
  deleteAppSetting(w, jobsKey(root.id));
  clearBatchNotice(w, root.id, NOTICE_KEY.checksBeingFixed);
  if (ended) for (const fix of ciFixesOf(w.tx, root)) deleteAppSetting(w, fixChecksKey(fix.id));
}

/**
 * Keeps the checks card of an open pull request whose checks fail in step with `repairs` and
 * `rerunRuns`, in the caller's write: the card asks about the failing checks nothing is correcting,
 * the root's tasks say what corrects the rest, and a check is asked about once its correction stops.
 * A run GitHub is running again covers every failed job of it, whatever its name. A check the builder
 * was asked about is not asked again while the spell lasts, so a dismissed card stays dismissed.
 * A job not asked about yet whose workflow run on this head is still going (`midRun`) waits for it,
 * whatever was asked about another run's job of the same name.
 */
export function followChecksCard(
  w: WriteContext,
  input: {
    readonly rootId: BatchId;
    readonly head: string | null;
    /** The failing checks the card may name: empty when the base's card covers them all. */
    readonly failing: readonly FailingCheckDto[];
    readonly repairs: ReadonlyMap<string, Repair>;
    /** The Actions runs of the head that 10db ran again and still waits on. */
    readonly rerunRuns: ReadonlySet<string>;
    readonly midRun: readonly FailingCheckDto[];
  },
): void {
  const { head, failing, repairs } = input;
  const root = getBatch(w.tx, input.rootId);
  // A stopped fix's card, or its pending notice, stands in for this one.
  if (root.ciStopped !== null) {
    clearBatchNotice(w, root.id, NOTICE_KEY.checksBeingFixed);
    return;
  }
  const key = prCardKey.checks(root.id);
  const cardOpen = findOpenByFoldKey(w.tx, root.projectId, key) !== undefined;
  const stored = readNames(w.tx, toldKey(root.id));
  const rerunning = new Set(
    root.prUrl === null ? [] : checksOfRuns(failing, root.prUrl, input.rerunRuns),
  );
  const uncorrected = failing.filter((c) => !repairs.has(c.name) && !rerunning.has(c));
  const corrected = failing.filter((c) => !uncorrected.includes(c));
  const notice = repairNotice(root, head, corrected, repairs);
  if (notice === null) clearBatchNotice(w, root.id, NOTICE_KEY.checksBeingFixed);
  else setBatchNotice(w, root.id, notice);

  const jobs = readJobs(w.tx, root.id);
  const before = new Set(jobs.asked);
  const midRun = new Set(head === null ? [] : input.midRun.map((c) => c.url));
  const started = repairStarted(w.tx, root, head);
  const deferred = uncorrected.filter(
    (c) => midRun.has(c.url) && !before.has(jobKey(c)) && !started.has(c.name),
  );
  const asked = uncorrected.filter((c) => !deferred.includes(c));
  const waiting = deferred.length > 0;
  // With nothing stored the spell has asked about everything it had, whatever became of the card.
  const told = new Set(stored ?? failing.filter((c) => !deferred.includes(c)).map((c) => c.name));
  // What an open card stops naming, it has to ask about again. A name it still asks about, of a job
  // in another run, stays told.
  if (cardOpen)
    for (const c of corrected)
      if (!asked.some((other) => other.name === c.name)) told.delete(c.name);
  const held = new Set(jobs.held);
  if (asked.length > 0) {
    const card = prCards.checksFailed(root, asked);
    // A job that waited was never asked about, though another job of its name may have been.
    if (asked.some((c) => !told.has(c.name) || held.has(jobKey(c))))
      raiseIn(w, root.projectId, card);
    // An open card names the checks it asks about now and links their latest runs.
    rewriteIn(w, root.projectId, card);
    for (const c of asked) {
      told.add(c.name);
      before.add(jobKey(c));
      held.delete(jobKey(c));
    }
  } else if (cardOpen && corrected.length > 0) {
    withdrawIn(w, root.projectId, [key]);
    told.clear();
  }

  // The base's card or a rerun holds every check back: whatever fails next is asked about.
  const heldBack =
    uncorrected.length === 0 &&
    corrected.every((c) => (repairs.get(c.name)?.kind ?? 'rerun') === 'rerun');
  if (heldBack) setAppSetting(w, toldKey(root.id), []);
  // A check still waiting for its run has not been told, so the list is kept for it.
  else if (waiting || (corrected.length > 0 && (stored !== null || cardOpen)))
    setAppSetting(w, toldKey(root.id), [...told]);
  else deleteAppSetting(w, toldKey(root.id));

  // A job never asked about waits for its rerun as one waits for its run, and is asked about after.
  const waitsForRerun = [...rerunning].filter((c) => !before.has(jobKey(c)));
  for (const c of [...deferred, ...waitsForRerun]) held.add(jobKey(c));
  if (heldBack) deleteAppSetting(w, jobsKey(root.id));
  else if (before.size > 0 || held.size > 0)
    setAppSetting(w, jobsKey(root.id), { asked: [...before], held: [...held] });
}
