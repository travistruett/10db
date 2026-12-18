import {
  AcceptanceVerdict,
  asksForMeasurement,
  BatchState,
  LEFT_OUT_NOTICE_KEY,
  CANNOT_TIME_PREFIX,
  BuilderOwns,
  builderOwnsOf,
  EvidenceKind,
  InboxAnswerRefused,
  type AcceptanceCriterionResult,
  type LandingDetail,
  InboxKind,
  OWNED_MEASURE_NOTE,
  ownedMeasureMet,
  ownedMeasureOf,
  PullRequestState,
  TaskStatus,
  WorkstreamState,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  addQaChecklistSteps,
  dropTaskCriteria,
  fixRoundOf,
  followUpChainOf,
  getBatch,
  getTask,
  getWorkstreamRow,
  hasCardByFoldKey,
  insertAcceptanceFollowUp,
  insertEvidence,
  itemsForWorkstreamOfKind,
  landingOf,
  listInPlaceDoneWorkstreamIdsSince,
  listShippedBatchIdsSince,
  listWorkstreamIdsInBatches,
  newestEvidenceOfKind,
  setUnprovenFollowUp,
  sourceRunOfFixTask,
  unprovenFollowUpOf,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { UnprovenWhy, type OutOfMovesMoves } from '../inbox';
import { acceptedCriteria } from './card';
import { tryItStep } from './hands';
import { unprovenResults } from './read';
import { ownedScopeOf } from './owned-scope';
import { measuredCardKey, raiseUnprovenOutOfMoves, unprovenCardKey } from './unproven-card';

/** A change gets its original attempt and at most two fix tasks, so three rounds in all. */
export const MAX_FIX_ROUNDS = 3;

/** How long after its batch shipped a change is still looked at by the sweep. */
export const LANDED_WINDOW_MS = 30 * 24 * 60 * 60_000;

export interface LandedDeps {
  readonly state: {
    readonly db: DbReader;
    write<T>(fn: (ctx: WriteContext) => T): T;
  };
  readonly log: { warn(fields: Record<string, unknown>, message: string): void };
}

/** The fold key of the card an earlier sweep raised asking the builder to try a change; its run is handled. */
const tryItFoldKey = (id: WorkstreamId): string => `try-it:${id}`;

const attemptNote = (attempt: number): string =>
  `Attempt ${String(attempt)} of ${String(MAX_FIX_ROUNDS)}: 10db couldn't prove these after the last attempt landed.`;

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
 * The results the run's last acceptance check left unproven that a session could still prove: the task still
 * names them and the builder has not accepted them. Empty for a run with no such check, or one stored before the
 * check recorded whether a Review followed, which the card it raised then acted on.
 *
 * A newest row that sent the run back holds the results of the pass that sent it back. A run that landed with a
 * send-back as its last read had no later pass write one (the judge was off), so those results still stand.
 */
function openUnprovenResults(
  db: DbReader,
  workstreamId: WorkstreamId,
): AcceptanceCriterionResult[] {
  const evidence = newestEvidenceOfKind(db, workstreamId, EvidenceKind.Acceptance);
  if (evidence?.kind !== EvidenceKind.Acceptance || evidence.detail === null) return [];
  const read = evidence.detail;
  if (!read.sentBack && read.reviewFollows === null) return [];
  const named = new Set(getTask(db, getWorkstreamRow(db, workstreamId).taskId).acceptanceCriteria);
  const accepted = acceptedCriteria(db, workstreamId);
  return unprovenResults(
    read.criteria.filter((c) => named.has(c.criterion) && !accepted.has(c.criterion)),
    read.reviewFollows ?? false,
  );
}

/**
 * The criteria the run's landing row left unread because 10db could not time them (no check on the landing, no
 * phase summary, or no such phase): setup, never proof, which the builder is told once.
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
  readonly cards: number;
}

const NOTHING: Settled = { steps: 0, followUps: 0, cards: 0 };

function settleRun(ctx: WriteContext, workstreamId: WorkstreamId): Settled {
  if (!runLanded(ctx.tx, workstreamId) || handledByOldCards(ctx.tx, workstreamId)) return NOTHING;
  const row = getWorkstreamRow(ctx.tx, workstreamId);
  const task = getTask(ctx.tx, row.taskId);

  const landing = landingOf(ctx.tx, workstreamId);
  if (landing !== null) readAtLanding(ctx, workstreamId, landing);

  const steps = hasCardByFoldKey(ctx.tx, row.projectId, tryItFoldKey(workstreamId))
    ? 0
    : addQaChecklistSteps(ctx, {
        projectId: row.projectId,
        goalId: task.goalId ?? null,
        taskId: task.id,
        workstreamId,
        steps: task.acceptanceCriteria.flatMap((c) => tryItStep(c) ?? []),
      });

  const everyResult = openUnprovenResults(ctx.tx, workstreamId);
  const untimed = untimedAtLanding(ctx.tx, workstreamId);
  if (everyResult.length === 0 && untimed.length === 0) return { ...NOTHING, steps };
  const follow = unprovenFollowUpOf(ctx.tx, workstreamId);

  // A measurement still open at landing (10db's own numbers over the bound, one it could not time, or one the lane
  // did not prove) puts one row, listing every open check, on the project's unproven card, and files no fix task:
  // one live thing per run. Once a fix task exists the rows are the fix path's: a cancelled fix adds its own.
  // A card an earlier sweep raised for this run and commit alone still counts as raised.
  const scope = ownedScopeOf(ctx.tx, row.projectId);
  const owned = (criterion: string): boolean => ownedMeasureOf(criterion, scope) !== null;
  if (
    follow === null &&
    (untimed.length > 0 ||
      everyResult.some((r) => owned(r.criterion) || asksForMeasurement(r.criterion)))
  ) {
    const key = measuredCardKey(workstreamId, landing?.landedSha ?? null);
    if (hasCardByFoldKey(ctx.tx, row.projectId, key)) return { ...NOTHING, steps };
    const added = raiseUnprovenOutOfMoves(ctx, {
      workstreamId,
      projectId: row.projectId,
      taskTitle: task.title,
      results: [...everyResult, ...untimed],
      attempts: fixRoundOf(ctx.tx, task.id),
      why:
        untimed.length === 0 && everyResult.every((r) => owned(r.criterion))
          ? UnprovenWhy.Measured
          : UnprovenWhy.OpenAtLanding,
    });
    return { ...NOTHING, steps, cards: added ? 1 : 0 };
  }
  if (everyResult.length === 0) return { ...NOTHING, steps };
  const cancelled =
    follow !== null &&
    (follow.taskId === null || getTask(ctx.tx, follow.taskId).status === TaskStatus.Cancelled);
  const results = everyResult;
  const open = results.map((r) => r.criterion);
  if (follow !== null) {
    if (
      !cancelled ||
      hasCardByFoldKey(ctx.tx, row.projectId, unprovenCardKey(workstreamId, follow.round))
    )
      return { ...NOTHING, steps };
    const added = raiseUnprovenOutOfMoves(ctx, {
      workstreamId,
      projectId: row.projectId,
      taskTitle: task.title,
      results,
      attempts: follow.round,
      why: follow.taskId === null ? UnprovenWhy.FixMissing : UnprovenWhy.FixCancelled,
    });
    return { ...NOTHING, steps, cards: added ? 1 : 0 };
  }

  const round = fixRoundOf(ctx.tx, task.id);
  if (round < MAX_FIX_ROUNDS) {
    const fix = insertAcceptanceFollowUp(ctx, task.id, {
      criteria: open,
      note: attemptNote(round + 1),
    });
    setUnprovenFollowUp(ctx, {
      taskId: fix.id,
      sourceWorkstreamId: workstreamId,
      round: round + 1,
    });
    return { ...NOTHING, steps, followUps: 1 };
  }
  if (hasCardByFoldKey(ctx.tx, row.projectId, unprovenCardKey(workstreamId, round)))
    return { ...NOTHING, steps };
  const added = raiseUnprovenOutOfMoves(ctx, {
    workstreamId,
    projectId: row.projectId,
    taskTitle: task.title,
    results,
    attempts: landedAttemptsOf(ctx.tx, task.id),
    why: UnprovenWhy.RoundsSpent,
  });
  return { ...NOTHING, steps, cards: added ? 1 : 0 };
}

/**
 * The runs that tried the chain's checks: the task that started it and each fix task still on record. A cancelled
 * fix's record is replaced by the one filed after it, so it never counts; the fix round, which keeps counting
 * cancelled fixes for the budget, can say more.
 */
function landedAttemptsOf(db: DbReader, taskId: TaskId): number {
  return 1 + followUpChainOf(db, taskId).filter((id) => sourceRunOfFixTask(db, id) !== null).length;
}

/**
 * Looks at each run whose change has landed: puts the steps only the builder can try on the QA checklist, files one
 * fix task for the checks a session could still prove (two at most per chain), and when those are spent or the fix
 * was cancelled adds the run as a row of the project's one Out of moves card. Each run is one write that reads what the last sweep wrote, so a
 * repeat or a restart does nothing twice. A run it cannot read is logged and left; the rest go on.
 */
export function settleLandedRuns(
  deps: LandedDeps,
  workstreamIds: readonly WorkstreamId[],
): Settled {
  let steps = 0;
  let followUps = 0;
  let cards = 0;
  for (const id of workstreamIds) {
    try {
      const done = deps.state.write((ctx) => settleRun(ctx, id));
      steps += done.steps;
      followUps += done.followUps;
      cards += done.cards;
    } catch (error) {
      deps.log.warn({ err: error, workstreamId: id }, 'could not settle a landed run');
    }
  }
  return { steps, followUps, cards };
}

/**
 * Settles the run a fix task was filed for, when `taskId` is one: a cancelled fix leaves the run's checks with no
 * attempt, so it raises the card at once instead of waiting for a sweep that may never look at the run again.
 */
export function settleFixTaskSource(deps: LandedDeps, taskId: TaskId): Settled {
  const source = sourceRunOfFixTask(deps.state.db, taskId);
  return source === null ? NOTHING : settleLandedRuns(deps, [source]);
}

/**
 * The runs that landed within the window, for the sweeps at start and every hour: the runs of the batches that
 * shipped, and the runs delivered in place that finished, so a sweep missed at a run's end is made up.
 */
export function recentlyLandedRuns(db: DbReader, nowMs: number): WorkstreamId[] {
  const since = new Date(nowMs - LANDED_WINDOW_MS).toISOString();
  return [
    ...listWorkstreamIdsInBatches(db, listShippedBatchIdsSince(db, since)),
    ...listInPlaceDoneWorkstreamIdsSince(db, since),
  ];
}

/** The moves the Out of moves card's answers make for a landed run's unproven checks. */
export function createUnprovenMoves(
  state: LandedDeps['state'],
): Pick<OutOfMovesMoves, 'fixUnproven' | 'dropUnproven'> {
  return {
    fixUnproven: (id, note) => {
      state.write((ctx) => {
        const open = openUnprovenResults(ctx.tx, id).map((r) => r.criterion);
        // Thrown before the answer is written, so the card stays open.
        if (open.length === 0)
          throw new InboxAnswerRefused('Nothing is left to prove on this task');
        const taskId = getWorkstreamRow(ctx.tx, id).taskId;
        const round = unprovenFollowUpOf(ctx.tx, id)?.round ?? fixRoundOf(ctx.tx, taskId);
        const fix = insertAcceptanceFollowUp(ctx, taskId, {
          criteria: open,
          note: note ?? attemptNote(round + 1),
        });
        setUnprovenFollowUp(ctx, { taskId: fix.id, sourceWorkstreamId: id, round: round + 1 });
      });
    },
    dropUnproven: (id) => {
      state.write((ctx) => {
        // A measurement 10db could not time reads unread, not unproven: Drop takes it off too, or the run never verifies.
        const open = [...openUnprovenResults(ctx.tx, id), ...untimedAtLanding(ctx.tx, id)].map(
          (r) => r.criterion,
        );
        const chain: TaskId[] = followUpChainOf(ctx.tx, getWorkstreamRow(ctx.tx, id).taskId);
        for (const taskId of chain) dropTaskCriteria(ctx, taskId, open);
      });
    },
  };
}
