import {
  AcceptanceVerdict,
  asksForMeasurement,
  BatchState,
  criterionClassByTable,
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
  type TaskDto,
  type TaskId,
  type WorkstreamId,
  type WorkstreamStep,
} from '@10db/contracts';
import {
  addQaChecklistSteps,
  dropOpenQaChecklistSteps,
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
  qaChecklistStepsOf,
  setUnprovenFollowUp,
  sourceRunOfFixTask,
  unprovenFollowUpOf,
  type DbReader,
  type QaChecklistStep,
  type WorkstreamRow,
  type WriteContext,
} from '@10db/db';
import { isStopDue } from '../team';
import { agentCheckOf } from './agent-check';
import { acceptedCriteria } from './card';
import { onlyBuilderBecause, tryItStep } from './hands';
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
const attemptOf = (attempt: number): string =>
  `Attempt ${String(attempt)}${attempt > MAX_FIX_ROUNDS ? '' : ` of ${String(MAX_FIX_ROUNDS)}`}`;

const attemptNote = (attempt: number): string =>
  `${attemptOf(attempt)}: 10db couldn't prove these after the last attempt landed.`;

/** What the last agent to try is told, where the one before it found nothing to change. */
const checkNote = (attempt: number): string =>
  `${attemptOf(attempt)}: the last attempt found nothing to change, so this is a check, not a build. Try each criterion in the running app or by running the code, and say what you saw in a \`Checked:\` line. Change code only where a criterion turns out not to hold: a run with no commits is a good result here, for the reviewer too.`;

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

const NO_AGENT_CHECKED = 'No agent said it checked this.';

/**
 * The checklist step for a criterion to be tried, not read off the change, with why it is the builder's: what only they
 * have, or what an agent said it could not do. Null for any other criterion, and for one an agent checked itself.
 */
function handsStepOf(criterion: string, steps: readonly WorkstreamStep[]): QaChecklistStep | null {
  const step = tryItStep(criterion);
  if (step === null) return null;
  const needs = onlyBuilderBecause(criterion);
  const said = agentCheckOf(steps, criterion);
  if (needs === null && said?.checked === true) return null;
  const left = said === null || said.checked ? null : said.words;
  return { step, note: [needs, left].filter((p) => p !== null).join(' ') || NO_AGENT_CHECKED };
}

/**
 * The checklist step for an open result no change can settle: one classed the builder's by a table that no longer
 * names it, or one whose proof lives outside the checkout. A criterion the table does name is `handsStepOf`'s.
 */
function placedStepOf(
  { result, cls }: Placed,
  steps: readonly WorkstreamStep[],
): QaChecklistStep | null {
  const { criterion, drafted } = result;
  const said = agentCheckOf(steps, criterion);
  switch (cls) {
    case CriterionClass.Builder:
      return tryItStep(criterion) !== null || said?.checked === true
        ? null
        : { step: `By hand: ${criterion}`, note: said?.words ?? NO_AGENT_CHECKED };
    case CriterionClass.Outside:
      return said?.checked === true
        ? null
        : {
            step:
              drafted === undefined
                ? `Outside this repository: ${criterion}`
                : `${drafted} (${criterion})`,
            note: said?.words ?? 'Its proof is outside this repository.',
          };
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

/** The fix task's run when it is over and made no change; null while it runs, or when it changed something. */
function endedWithNoChange(db: DbReader, fixTaskId: TaskId): WorkstreamRow | null {
  const latest = latestWorkstreamOf(db, fixTaskId);
  if (latest === undefined) return null;
  const run = getWorkstreamRow(db, latest.id);
  const over =
    run.state === WorkstreamState.Done ||
    (run.state === WorkstreamState.Failed &&
      run.failureKind === WorkstreamFailure.NothingBuilt &&
      !isStopDue(db, run.id));
  return over && changedNothing(db, run.id) ? run : null;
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

/** The steps a run's landing leaves the builder, by the criterion each is for. */
function landedStepsOf(
  db: DbReader,
  row: WorkstreamRow,
  task: TaskDto,
  placed: readonly Placed[],
): Map<string, QaChecklistStep> {
  const scope = ownedScopeOf(db, row.projectId);
  const steps = new Map<string, QaChecklistStep>();
  for (const criterion of task.acceptanceCriteria) {
    const step = handsStepOf(criterion, row.steps);
    if (step !== null) steps.set(criterion, step);
  }
  for (const open of placed) {
    const { criterion } = open.result;
    const step = placedStepOf(open, row.steps);
    if (step !== null) steps.set(criterion, step);
    // A measurement the lane did not record is the builder's to take: a step, not a round.
    else if (
      open.cls === CriterionClass.Code &&
      ownedMeasureOf(criterion, scope) === null &&
      asksForMeasurement(criterion)
    )
      steps.set(criterion, {
        step: `Take the measurement yourself: ${criterion}`,
        note: 'No agent recorded the numbers.',
      });
  }
  return steps;
}

/**
 * The steps the builder's own ask adds (`builderChecks`): each criterion with no step already, in its own words, or
 * the whole task where it names none. A criterion about later runs, checks or a process has nothing to try.
 */
function askedStepsOf(
  db: DbReader,
  row: WorkstreamRow,
  task: TaskDto,
  landed: ReadonlyMap<string, QaChecklistStep>,
): QaChecklistStep[] {
  const asked = 'You asked to check this.';
  if (task.acceptanceCriteria.length === 0) return [{ step: `Try it: ${task.title}`, note: asked }];
  const listed = new Set(qaChecklistStepsOf(db, row.id).map((s) => s.step));
  return task.acceptanceCriteria
    .filter(
      (c) =>
        !landed.has(c) &&
        !listed.has(couldNotProve(c)) &&
        deferredProof(c) === null &&
        criterionClassByTable(c) !== CriterionClass.Void,
    )
    .map((c) => {
      const said = agentCheckOf(row.steps, c);
      return {
        step: c,
        note: said?.checked === true ? `${asked} An agent saw: ${said.words}` : asked,
      };
    });
}

const couldNotProve = (criterion: string): string => `Couldn't prove: ${criterion}`;

function addSteps(
  ctx: WriteContext,
  row: WorkstreamRow,
  task: TaskDto,
  steps: readonly QaChecklistStep[],
): number {
  return addQaChecklistSteps(ctx, {
    projectId: row.projectId,
    goalId: task.goalId ?? null,
    taskId: task.id,
    workstreamId: row.id,
    steps,
  });
}

/** Files the next task of the chain for `criteria`, to finish what `run` left unproven. */
function fileFix(
  ctx: WriteContext,
  run: WorkstreamRow,
  criteria: readonly string[],
  round: number,
  note: string,
): void {
  const fix = insertAcceptanceFollowUp(ctx, run.taskId, { criteria, note });
  setUnprovenFollowUp(ctx, { taskId: fix.id, sourceWorkstreamId: run.id, round });
}

/**
 * Settles what `source` left unproven once the fix filed for it ended with no change. One more agent is asked to check
 * it, while the chain has a round left; what that one can't show either goes on the checklist, on the source's task. A
 * fix still under way, cancelled, gone or that changed something settles nothing here.
 */
function settleEndedFix(
  ctx: WriteContext,
  source: WorkstreamRow,
  task: TaskDto,
  results: readonly AcceptanceCriterionResult[],
): Settled {
  const tried: WorkstreamRow[] = [];
  let follow = unprovenFollowUpOf(ctx.tx, source.id);
  while (follow !== null) {
    if (follow.taskId === null || getTask(ctx.tx, follow.taskId).status === TaskStatus.Cancelled)
      return NOTHING;
    const run = endedWithNoChange(ctx.tx, follow.taskId);
    if (run === null) return NOTHING;
    tried.push(run);
    follow = unprovenFollowUpOf(ctx.tx, run.id);
  }
  const last = tried.at(-1);
  if (last === undefined) return NOTHING;
  const proved = provedByFix(ctx.tx, source.id);
  // One already on the list, from this run or the fix's own, was settled there: no agent is sent after it.
  const listed = new Set(
    [source, ...tried].flatMap((run) => qaChecklistStepsOf(ctx.tx, run.id).map((s) => s.step)),
  );
  const left = results
    .map((r) => r.criterion)
    .filter((c) => !proved.has(c) && !listed.has(couldNotProve(c)));
  if (left.length === 0) return NOTHING;
  const round = fixRoundOf(ctx.tx, last.taskId);
  if (round < MAX_FIX_ROUNDS) {
    fileFix(ctx, last, left, round + 1, checkNote(round + 1));
    return { steps: 0, followUps: 1 };
  }
  return {
    ...NOTHING,
    steps: addSteps(
      ctx,
      source,
      task,
      // One the builder asked to check is on the list in its own words already.
      left
        .filter((c) => !listed.has(c))
        .map((c) => {
          const said = agentCheckOf(last.steps, c);
          return {
            step: couldNotProve(c),
            note:
              said === null || said.checked
                ? `Agents tried ${String(tried.length + 1)} times and couldn't show it.`
                : said.words,
          };
        }),
    ),
  };
}

/**
 * The nearest run up the chain from a fix task whose change is out: the one that says what comes next. A fix that
 * built nothing never lands, so a chain through one settles from the run before it. Null when the task fixes no run.
 */
function landedSourceOf(db: DbReader, fixTaskId: TaskId): WorkstreamId | null {
  const source = sourceRunOfFixTask(db, fixTaskId);
  if (source === null || runLanded(db, source)) return source;
  return landedSourceOf(db, getWorkstreamRow(db, source).taskId);
}

function settleRun(ctx: WriteContext, workstreamId: WorkstreamId): Settled {
  if (!runLanded(ctx.tx, workstreamId) || handledByOldCards(ctx.tx, workstreamId)) return NOTHING;
  const row = getWorkstreamRow(ctx.tx, workstreamId);
  const task = getTask(ctx.tx, row.taskId);

  const landing = landingOf(ctx.tx, workstreamId);
  if (landing !== null) readAtLanding(ctx, workstreamId, landing);

  const placed = placedResults(ctx.tx, workstreamId);
  const landed = landedStepsOf(ctx.tx, row, task, placed);
  const steps =
    (hasCardByFoldKey(ctx.tx, row.projectId, tryItFoldKey(workstreamId))
      ? 0
      : addSteps(ctx, row, task, [...landed.values()])) +
    (task.builderChecks ? addSteps(ctx, row, task, askedStepsOf(ctx.tx, row, task, landed)) : 0);

  // A fix run that changed nothing proved nothing new: the run it was filed for says what comes next.
  const source = landedSourceOf(ctx.tx, task.id);
  if (source !== null && changedNothing(ctx.tx, workstreamId)) {
    const settled = settleRun(ctx, source);
    return { ...settled, steps: steps + settled.steps };
  }

  // A measurement 10db times itself, over its bound or not timed, is on the task (`openChecksOf`): no session can prove
  // what only the landing shows.
  const scope = ownedScopeOf(ctx.tx, row.projectId);
  const results = placed
    .filter((p) => p.cls === CriterionClass.Code)
    .map((p) => p.result)
    .filter((r) => ownedMeasureOf(r.criterion, scope) === null && !asksForMeasurement(r.criterion));
  if (results.length === 0) return { ...NOTHING, steps };

  if (unprovenFollowUpOf(ctx.tx, workstreamId) !== null) {
    const settled = settleEndedFix(ctx, row, task, results);
    return { ...settled, steps: steps + settled.steps };
  }

  const round = fixRoundOf(ctx.tx, task.id);
  // The rounds are spent: the checks stay on the task, and nothing is asked.
  if (round >= MAX_FIX_ROUNDS) return { ...NOTHING, steps };
  fileFix(
    ctx,
    row,
    results.map((r) => r.criterion),
    round + 1,
    attemptNote(round + 1),
  );
  return { steps, followUps: 1 };
}

/**
 * Looks at each run whose change has landed: puts what no agent could check, and what the builder asked to, on the QA
 * checklist, and files one fix task for the checks a session could still prove (two at most per chain). It asks the builder nothing: once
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
  const source = landedSourceOf(deps.state.db, taskId);
  return source === null ? NOTHING : settleLandedRuns(deps, [source]);
}

/**
 * Puts the checks the builder asked for on the list when they ask after the task landed, and takes the unticked ones
 * off when they stop asking. Before it lands there is nothing to try: the landing's own sweep adds them.
 */
export function settleBuilderChecks(deps: LandedDeps, taskId: TaskId): void {
  const run = latestWorkstreamOf(deps.state.db, taskId);
  if (run === undefined || !runLanded(deps.state.db, run.id)) return;
  const { builderChecks } = getTask(deps.state.db, taskId);
  if (!builderChecks && qaChecklistStepsOf(deps.state.db, run.id).length === 0) return;
  deps.state.write((ctx) => {
    const row = getWorkstreamRow(ctx.tx, run.id);
    const task = getTask(ctx.tx, taskId);
    const asked = askedStepsOf(
      ctx.tx,
      row,
      task,
      landedStepsOf(ctx.tx, row, task, placedResults(ctx.tx, row.id)),
    );
    if (task.builderChecks) addSteps(ctx, row, task, asked);
    else
      dropOpenQaChecklistSteps(
        ctx,
        row.id,
        asked.map((s) => s.step),
      );
  });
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

/**
 * The criteria the run's fix task, or one filed after it, landed and proved, or the builder accepted there, and those
 * an agent of a fix that needed no change says it checked.
 */
function provedByFix(db: DbReader, workstreamId: WorkstreamId): ReadonlySet<string> {
  const fixTaskId = unprovenFollowUpOf(db, workstreamId)?.taskId ?? null;
  if (fixTaskId === null) return new Set();
  const run = latestWorkstreamOf(db, fixTaskId);
  if (run === undefined) return new Set();
  const unchanged = endedWithNoChange(db, fixTaskId);
  const checked =
    unchanged === null
      ? []
      : getTask(db, fixTaskId).acceptanceCriteria.filter(
          (c) => agentCheckOf(unchanged.steps, c)?.checked === true,
        );
  if (!runLanded(db, run.id)) return new Set([...checked, ...provedByFix(db, run.id)]);
  const { results, reviewFollows } = openResults(db, run.id);
  const proved = results
    .filter(
      (r) =>
        r.verdict === AcceptanceVerdict.Met ||
        (r.verdict === AcceptanceVerdict.Unclear && reviewFollows),
    )
    .map((r) => r.criterion);
  return new Set([
    ...checked,
    ...proved,
    ...acceptedCriteria(db, run.id),
    ...provedByFix(db, run.id),
  ]);
}

/**
 * The checks the task's merged change left open, each with what its last read found: not met, unclear with no Review to
 * read it, not timed at landing, or a step the builder has yet to tick, since no agent checked it. A check a later fix
 * task proved is left out, as is one the task no longer names.
 * Empty until the change is out. The task's drawer shows these; no card does.
 */
export function openChecksOf(db: DbReader, taskId: TaskId): OpenCheckDto[] {
  const run = latestWorkstreamOf(db, taskId);
  if (run === undefined || !runLanded(db, run.id)) return [];
  const unticked = new Map(
    qaChecklistStepsOf(db, run.id).flatMap((s) => (s.doneAt === null ? [[s.step, s.note]] : [])),
  );
  const open = [
    ...placedResults(db, run.id)
      .filter((p) => p.cls !== CriterionClass.Void && tryItStep(p.result.criterion) === null)
      .map((p) => p.result),
    ...untimedAtLanding(db, run.id),
    ...getTask(db, taskId).acceptanceCriteria.flatMap((criterion) => {
      const step = tryItStep(criterion);
      return step === null || !unticked.has(step)
        ? []
        : [
            {
              criterion,
              verdict: AcceptanceVerdict.Unclear,
              note: `It is on your QA checklist. ${unticked.get(step) ?? ''}`.trim(),
            },
          ];
    }),
  ];
  if (open.length === 0) return [];
  const proved = provedByFix(db, run.id);
  return open.flatMap((r) =>
    r.verdict === AcceptanceVerdict.Met || proved.has(r.criterion)
      ? []
      : [{ criterion: r.criterion, verdict: r.verdict, found: foundNote(r.note) }],
  );
}
