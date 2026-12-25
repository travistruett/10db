import {
  AcceptanceVerdict,
  asksForMeasurement,
  BatchState,
  LEFT_OUT_NOTICE_KEY,
  CANNOT_TIME_PREFIX,
  BuilderOwns,
  builderOwnsOf,
  CriterionClass,
  deferredProof,
  EvidenceKind,
  foundNote,
  type AcceptanceCriterionResult,
  type LandingDetail,
  InboxKind,
  OWNED_MEASURE_NOTE,
  ownedMeasureMet,
  ownedMeasureOf,
  PullRequestState,
  TaskStatus,
  WorkstreamFailure,
  WorkstreamState,
  type OpenCheckDto,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  addQaChecklistSteps,
  fixRoundOf,
  getBatch,
  getTask,
  getWorkstreamRow,
  hasCardByFoldKey,
  insertAcceptanceFollowUp,
  insertEvidence,
  itemsForWorkstreamOfKind,
  landingOf,
  latestWorkstreamOf,
  listEvidence,
  listInPlaceDoneWorkstreamIdsSince,
  listShippedBatchIdsSince,
  listUnprovenFollowUpSources,
  listWorkstreamIdsInBatches,
  listWorkstreamIdsTouchedSince,
  newestEvidenceOfKind,
  setUnprovenFollowUp,
  sourceRunOfFixTask,
  unprovenFollowUpOf,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { isStopDue } from '../team';
import { acceptedCriteria } from './card';
import { tryItStep } from './hands';
import { placeCriterion } from './place';
import { ownedScopeOf } from './owned-scope';

/** A change gets its original attempt and at most two fix tasks, so three rounds in all. */
export const MAX_FIX_ROUNDS = 3;

/** How long after its batch shipped a change is still looked at by the sweep. */
export const LANDED_WINDOW_MS = 30 * 24 * 60 * 60_000;

/** How long after a run landed or was last touched the hourly pass looks at it again. */
const HOURLY_LANDED_WINDOW_MS = 24 * 60 * 60_000;

export interface LandedDeps {
  readonly state: {
    readonly db: DbReader;
    write<T>(fn: (ctx: WriteContext) => T): T;
  };
  readonly log: { warn(fields: Record<string, unknown>, message: string): void };
}

/** The fold key of the card an earlier sweep raised asking the builder to try a change; its run is handled. */
const tryItFoldKey = (id: WorkstreamId): string => `try-it:${id}`;

// A fix the builder asks for after the last round has no total to be counted against.
const attemptNote = (attempt: number): string => {
  const of = attempt > MAX_FIX_ROUNDS ? '' : ` of ${String(MAX_FIX_ROUNDS)}`;
  return `Attempt ${String(attempt)}${of}: 10db couldn't prove these after the last attempt landed.`;
};

/**
 * Whether the run's change is out: a run delivered in place is out once it is Done; any other is out once its
 * batch shipped with its pull request merged, or shipped with no pull request made. A batch member counts only
 * when it is Done, or Failed and shipped anyway (no left-out notice: its commits are in the pull request). A
 * held run left out had its commits reverted, and the cancelled row a carry leaves behind never delivered.
 */
export function runLanded(db: DbReader, workstreamId: WorkstreamId): boolean {
  const row = getWorkstreamRow(db, workstreamId);
  if (row.batchId === null) return row.state === WorkstreamState.Done;
  const shippedAnyway =
    row.state === WorkstreamState.Failed && row.notice?.key !== LEFT_OUT_NOTICE_KEY;
  if (row.state !== WorkstreamState.Done && !shippedAnyway) return false;
  const batch = getBatch(db, row.batchId);
  if (batch.state !== BatchState.Shipped) return false;
  return batch.prUrl === null ? batch.pr === null : batch.pr?.state === PullRequestState.Merged;
}

/**
 * Whether an acceptance card other than a product call ever targeted the run, in any state. Such a run was
 * handled by the cards that came before the sweep, so it is left as it was.
 */
function handledByOldCards(db: DbReader, workstreamId: WorkstreamId): boolean {
  return itemsForWorkstreamOfKind(db, workstreamId, InboxKind.Acceptance).some(
    (card) => builderOwnsOf(card) !== BuilderOwns.ProductAndTaste,
  );
}

/**
 * The run's last read, less what the task no longer names and what the builder accepted. Empty for a run with no such
 * read, or one stored before the read recorded whether a Review followed, which the card it raised then acted on.
 *
 * A newest row that sent the run back holds the results of the pass that sent it back. A run that landed with a
 * send-back as its last read had no later pass write one (the judge was off), so those results still stand.
 */
function openResults(
  db: DbReader,
  workstreamId: WorkstreamId,
): { results: AcceptanceCriterionResult[]; reviewFollows: boolean } {
  const evidence = newestEvidenceOfKind(db, workstreamId, EvidenceKind.Acceptance);
  if (evidence?.kind !== EvidenceKind.Acceptance || evidence.detail === null)
    return { results: [], reviewFollows: false };
  const read = evidence.detail;
  if (!read.sentBack && read.reviewFollows === null) return { results: [], reviewFollows: false };
  const named = new Set(getTask(db, getWorkstreamRow(db, workstreamId).taskId).acceptanceCriteria);
  const accepted = acceptedCriteria(db, workstreamId);
  return {
    results: read.criteria.filter((c) => named.has(c.criterion) && !accepted.has(c.criterion)),
    reviewFollows: read.reviewFollows ?? false,
  };
}

/** An open result and where it is settled. */
interface Placed {
  readonly result: AcceptanceCriterionResult;
  readonly cls: CriterionClass;
}

/**
 * Every result of the run's last read that is open (not met, or unclear where no Review follows) and left to no
 * pattern or standing, each with its class: the one the read stored, else what the closed tables say, else code.
 */
function placedResults(db: DbReader, workstreamId: WorkstreamId): Placed[] {
  const { results, reviewFollows } = openResults(db, workstreamId);
  return results
    .filter(
      (r) =>
        deferredProof(r.criterion) === null &&
        r.standing === undefined &&
        (r.verdict === AcceptanceVerdict.NotMet ||
          (r.verdict === AcceptanceVerdict.Unclear && !reviewFollows)),
    )
    .map((result) => ({
      result,
      cls: result.class ?? placeCriterion(result.criterion) ?? CriterionClass.Code,
    }));
}

/** The checklist step for a criterion that is the builder's to prove, or one whose proof lives outside the checkout. */
function checklistStepOf({ result, cls }: Placed): string | null {
  switch (cls) {
    case CriterionClass.Builder:
      return tryItStep(result.criterion) ?? `By hand: ${result.criterion}`;
    case CriterionClass.Outside:
      return result.drafted === undefined
        ? `Outside this repository: ${result.criterion}`
        : `${result.drafted} (${result.criterion})`;
    case CriterionClass.Code:
    case CriterionClass.Void:
      return null;
  }
}

/**
 * Whether the run changed nothing: it failed as nothing built, or its last acceptance read (not the landing's copy of
 * it) was made with no commits.
 */
function changedNothing(db: DbReader, workstreamId: WorkstreamId): boolean {
  if (getWorkstreamRow(db, workstreamId).failureKind === WorkstreamFailure.NothingBuilt)
    return true;
  const last = listEvidence(db, workstreamId).findLast(
    (e) => e.kind === EvidenceKind.Acceptance && e.detail?.atLanding !== true,
  );
  return last !== undefined && last.commitShas.length === 0;
}

/** Whether the fix task's run is over and made no change: the chain ends there. */
function fixEndedWithNoChange(db: DbReader, fixTaskId: TaskId): boolean {
  const run = latestWorkstreamOf(db, fixTaskId);
  if (run === undefined) return false;
  const over =
    run.state === WorkstreamState.Done ||
    (run.state === WorkstreamState.Failed &&
      run.failureKind === WorkstreamFailure.NothingBuilt &&
      !isStopDue(db, run.id));
  return over && changedNothing(db, run.id);
}

/**
 * The criteria the run's landing row left unread because 10db could not time them (no check on the landing, no
 * phase summary, or no such phase): setup, never proof.
 */
function untimedAtLanding(db: DbReader, workstreamId: WorkstreamId): AcceptanceCriterionResult[] {
  const newest = newestEvidenceOfKind(db, workstreamId, EvidenceKind.Acceptance);
  if (newest?.kind !== EvidenceKind.Acceptance || newest.detail?.atLanding !== true) return [];
  const named = new Set(getTask(db, getWorkstreamRow(db, workstreamId).taskId).acceptanceCriteria);
  const accepted = acceptedCriteria(db, workstreamId);
  return newest.detail.criteria.filter(
    (r) =>
      r.verdict === AcceptanceVerdict.Unread &&
      r.note.startsWith(CANNOT_TIME_PREFIX) &&
      named.has(r.criterion) &&
      !accepted.has(r.criterion),
  );
}

/**
 * Writes the acceptance row of a landing: the run's last read with each criterion 10db was to time (its result
 * says "10db measures this at landing") replaced by the landing's numbers (`ownedMeasureMet`). It copies
 * `reviewFollows` and `sentBack` as they were, so the rest of the sweep reads the row as it read the one before.
 * One row per landing: a run whose newest row is already the landing's is left as it is.
 */
function readAtLanding(
  ctx: WriteContext,
  workstreamId: WorkstreamId,
  landing: LandingDetail,
): void {
  const newest = newestEvidenceOfKind(ctx.tx, workstreamId, EvidenceKind.Acceptance);
  const prior = newest?.kind === EvidenceKind.Acceptance ? newest.detail : null;
  if (prior === null) return;
  const accepted = acceptedCriteria(ctx.tx, workstreamId);
  const timed = (r: AcceptanceCriterionResult): boolean =>
    r.note === OWNED_MEASURE_NOTE && !accepted.has(r.criterion);
  if (!prior.criteria.some(timed)) return;
  const criteria = prior.criteria.map((r) =>
    timed(r) ? ownedMeasureMet(r.criterion, landing) : r,
  );
  const notMet = criteria.filter((c) => c.verdict === AcceptanceVerdict.NotMet).length;
  insertEvidence(ctx, {
    workstreamId,
    kind: EvidenceKind.Acceptance,
    command: null,
    exitCode: null,
    summary: `${String(notMet)} of ${String(criteria.length)} criteria not met at landing`,
    logPath: null,
    commitShas: [landing.landedSha],
    detail: {
      criteria,
      unasked: prior.unasked,
      sentBack: prior.sentBack,
      reviewFollows: prior.reviewFollows,
      tryIt: false,
      atLanding: true,
    },
  });
}

/** What a sweep of one run did. */
interface Settled {
  readonly steps: number;
  readonly followUps: number;
}

const NOTHING: Settled = { steps: 0, followUps: 0 };

function settleRun(ctx: WriteContext, workstreamId: WorkstreamId): Settled {
  if (!runLanded(ctx.tx, workstreamId) || handledByOldCards(ctx.tx, workstreamId)) return NOTHING;
  const row = getWorkstreamRow(ctx.tx, workstreamId);
  const task = getTask(ctx.tx, row.taskId);

  const landing = landingOf(ctx.tx, workstreamId);
  if (landing !== null) readAtLanding(ctx, workstreamId, landing);

  const handledByTryItCard = hasCardByFoldKey(ctx.tx, row.projectId, tryItFoldKey(workstreamId));
  const addSteps = (texts: readonly string[]): number =>
    handledByTryItCard
      ? 0
      : addQaChecklistSteps(ctx, {
          projectId: row.projectId,
          goalId: task.goalId ?? null,
          taskId: task.id,
          workstreamId,
          steps: texts,
        });
  const placed = placedResults(ctx.tx, workstreamId);
  // The builder's and the outside-the-checkout criteria are checklist steps, never a task.
  const steps = addSteps([
    ...task.acceptanceCriteria.flatMap((c) => tryItStep(c) ?? []),
    ...placed.flatMap((p) => checklistStepOf(p) ?? []),
  ]);

  const scope = ownedScopeOf(ctx.tx, row.projectId);
  const owned = (criterion: string): boolean => ownedMeasureOf(criterion, scope) !== null;
  const code = placed.filter((p) => p.cls === CriterionClass.Code).map((p) => p.result);
  // A measurement the lane did not record is the builder's to take: a step, not a round. One 10db times itself, over
  // its bound or not timed, is on the task (`openChecksOf`): no session can prove what only the landing shows.
  const measuredByHand = code.filter((r) => !owned(r.criterion) && asksForMeasurement(r.criterion));
  const measuredSteps =
    measuredByHand.length === 0
      ? 0
      : addSteps(measuredByHand.map((r) => `Take the measurement yourself: ${r.criterion}`));
  const results = code.filter((r) => !owned(r.criterion) && !asksForMeasurement(r.criterion));
  const withSteps = steps + measuredSteps;
  if (results.length === 0) return { ...NOTHING, steps: withSteps };

  const checklistTheRest = (): number =>
    addSteps(results.map((r) => `Couldn't prove: ${r.criterion}`));
  const follow = unprovenFollowUpOf(ctx.tx, workstreamId);
  if (follow !== null) {
    // A fix that made no change ends the chain: what it was filed for goes to the checklist. One that was cancelled
    // is settled by that, and one that is gone has no one to ask: the checks stay on the task.
    const ended =
      follow.taskId !== null &&
      getTask(ctx.tx, follow.taskId).status !== TaskStatus.Cancelled &&
      fixEndedWithNoChange(ctx.tx, follow.taskId);
    return { ...NOTHING, steps: withSteps + (ended ? checklistTheRest() : 0) };
  }

  // A fix run that changed nothing ends its chain here, in the run's own sweep.
  if (sourceRunOfFixTask(ctx.tx, task.id) !== null && changedNothing(ctx.tx, workstreamId))
    return { ...NOTHING, steps: withSteps + checklistTheRest() };

  const round = fixRoundOf(ctx.tx, task.id);
  // The rounds are spent: the checks stay on the task, and nothing is asked.
  if (round >= MAX_FIX_ROUNDS) return { ...NOTHING, steps: withSteps };
  const fix = insertAcceptanceFollowUp(ctx, task.id, {
    criteria: results.map((r) => r.criterion),
    note: attemptNote(round + 1),
  });
  setUnprovenFollowUp(ctx, {
    taskId: fix.id,
    sourceWorkstreamId: workstreamId,
    round: round + 1,
  });
  return { steps: withSteps, followUps: 1 };
}

/**
 * Looks at each run whose change has landed: puts the steps only the builder can try on the QA checklist, files one
 * fix task for the checks a session could still prove (two at most per chain). It asks the builder nothing: once
 * those are spent, or the fix was cancelled, the checks stay on the task (`openChecksOf`). Each run is one write that
 * reads what the last sweep wrote, so a repeat or a restart does nothing twice. A run it cannot read is logged and
 * left; the rest go on.
 */
export function settleLandedRuns(
  deps: LandedDeps,
  workstreamIds: readonly WorkstreamId[],
): Settled {
  let steps = 0;
  let followUps = 0;
  for (const id of workstreamIds) {
    try {
      const done = deps.state.write((ctx) => settleRun(ctx, id));
      steps += done.steps;
      followUps += done.followUps;
    } catch (error) {
      deps.log.warn({ err: error, workstreamId: id }, 'could not settle a landed run');
    }
  }
  return { steps, followUps };
}

/**
 * Settles the run a fix task was filed for, when `taskId` is one: a fix that ended with no change puts the run's
 * checks on the checklist at once, instead of at a sweep that may never look at the run again.
 */
export function settleFixTaskSource(deps: LandedDeps, taskId: TaskId): Settled {
  const source = sourceRunOfFixTask(deps.state.db, taskId);
  return source === null ? NOTHING : settleLandedRuns(deps, [source]);
}

/**
 * The runs that landed within the window, for the sweeps at start and every hour: the runs of the batches that
 * shipped, and the runs delivered in place that finished, so a sweep missed at a run's end is made up.
 */
export function recentlyLandedRuns(
  db: DbReader,
  nowMs: number,
  windowMs: number = LANDED_WINDOW_MS,
): WorkstreamId[] {
  const since = new Date(nowMs - windowMs).toISOString();
  return [
    ...listWorkstreamIdsInBatches(db, listShippedBatchIdsSince(db, since)),
    ...listInPlaceDoneWorkstreamIdsSince(db, since),
  ];
}

/**
 * Which of `landed` the hourly pass still has a reason to look at. Within `HOURLY_LANDED_WINDOW_MS`: a run that
 * landed, whose own landing's sweep may have been missed, and one whose evidence or task changed, since a landing
 * recorded late and an edited task settle nothing by themselves. At any age: a run a fix task was filed for, since
 * a fix that fails with nothing built settles nothing either. Every other run was settled when it landed, and the
 * pass at the next start looks at the whole window again.
 */
export function landedRunsDueHourly(
  db: DbReader,
  landed: readonly WorkstreamId[],
  nowMs: number,
): WorkstreamId[] {
  const due = new Set([
    ...recentlyLandedRuns(db, nowMs, HOURLY_LANDED_WINDOW_MS),
    ...listWorkstreamIdsTouchedSince(db, new Date(nowMs - HOURLY_LANDED_WINDOW_MS).toISOString()),
    ...listUnprovenFollowUpSources(db),
  ]);
  return landed.filter((id) => due.has(id));
}

/** The criteria the run's fix task, or one filed after it, landed and proved, or the builder accepted there. */
function provedByFix(db: DbReader, workstreamId: WorkstreamId): ReadonlySet<string> {
  const fixTaskId = unprovenFollowUpOf(db, workstreamId)?.taskId ?? null;
  const run = fixTaskId === null ? undefined : latestWorkstreamOf(db, fixTaskId);
  if (run === undefined || !runLanded(db, run.id)) return new Set();
  const { results, reviewFollows } = openResults(db, run.id);
  const proved = results
    .filter(
      (r) =>
        r.verdict === AcceptanceVerdict.Met ||
        (r.verdict === AcceptanceVerdict.Unclear && reviewFollows),
    )
    .map((r) => r.criterion);
  return new Set([...proved, ...acceptedCriteria(db, run.id), ...provedByFix(db, run.id)]);
}

/**
 * The checks the task's merged change left open, each with what its last read found: not met, unclear with no Review to
 * read it, or not timed at landing. A check a later fix task proved is left out, as is one the task no longer names.
 * Empty until the change is out. The task's drawer shows these; no card does.
 */
export function openChecksOf(db: DbReader, taskId: TaskId): OpenCheckDto[] {
  const run = latestWorkstreamOf(db, taskId);
  if (run === undefined || !runLanded(db, run.id)) return [];
  const open = [
    ...placedResults(db, run.id)
      .filter((p) => p.cls !== CriterionClass.Void)
      .map((p) => p.result),
    ...untimedAtLanding(db, run.id),
  ];
  if (open.length === 0) return [];
  const proved = provedByFix(db, run.id);
  return open.flatMap((r) =>
    r.verdict === AcceptanceVerdict.Met || proved.has(r.criterion)
      ? []
      : [{ criterion: r.criterion, verdict: r.verdict, found: foundNote(r.note) }],
  );
}
