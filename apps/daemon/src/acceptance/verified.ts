import {
  AcceptanceVerdict,
  CriterionStanding,
  deferredProof,
  EvidenceKind,
  OWNED_MEASURE_NOTE,
  StepRole,
  TaskStatus,
  Verdict,
  type AcceptanceCriterionResult,
  type EvidenceDto,
  type TaskDto,
  type TaskId,
  type WorkstreamId,
  type WorkstreamStep,
} from '@10db/contracts';
import {
  getTask,
  getWorkstreamRow,
  isAcceptanceFollowUpOf,
  listEvidence,
  newestEvidenceOfKind,
  unprovenFollowUpOf,
  type DbReader,
} from '@10db/db';
import { acceptedCriteria } from './card';
import { tryItStep } from './hands';
import { unprovenResults } from './read';

// Whether a run, and an issue's whole chain of runs, landed on a full read. The rule that decides when a loop
// issue is called Done: anything unread, unproven, open or rejected keeps it at review, so a gap never counts as
// proof.

const REVIEWING: ReadonlySet<StepRole> = new Set([StepRole.Review, StepRole.Qa]);

/** The criteria a session could prove in the lane: not a step only the builder can try, nor a deferred proof. */
export function provableCriteria(criteria: readonly string[]): string[] {
  return criteria.filter((c) => tryItStep(c) === null && deferredProof(c) === null);
}

/**
 * The provable criteria `results` leave unread: absent from them or read as unread, and not accepted by the builder.
 * A criterion 10db times at landing (its unread note says so) is never one: no read before the landing settles it.
 */
export function unreadProvable(input: {
  readonly criteria: readonly string[];
  readonly accepted: ReadonlySet<string>;
  readonly results: readonly AcceptanceCriterionResult[];
}): string[] {
  const read = new Map(input.results.map((r) => [r.criterion, r.verdict]));
  const owned = new Set(
    input.results.filter((r) => r.note === OWNED_MEASURE_NOTE).map((r) => r.criterion),
  );
  return provableCriteria(input.criteria).filter(
    (c) =>
      !input.accepted.has(c) &&
      !owned.has(c) &&
      (read.get(c) ?? AcceptanceVerdict.Unread) === AcceptanceVerdict.Unread,
  );
}

/**
 * Whether a run has no usable acceptance read of its lane-provable criteria: the newest row is missing, is a
 * send-back or has no detail, or leaves one of them unread. False for a run with nothing provable to read.
 */
export function needsAcceptanceRead(input: {
  readonly criteria: readonly string[];
  readonly accepted: ReadonlySet<string>;
  readonly evidence: readonly EvidenceDto[];
}): boolean {
  const row = input.evidence.findLast((e) => e.kind === EvidenceKind.Acceptance);
  const results =
    row?.kind === EvidenceKind.Acceptance && row.detail !== null && !row.detail.sentBack
      ? row.detail.criteria
      : [];
  return unreadProvable({ criteria: input.criteria, accepted: input.accepted, results }).length > 0;
}

/**
 * Whether the run's evidence reads as verified: its newest gate passed, every Review and QA step approved, and
 * every criterion a session could prove was read as proved (or accepted by the builder). Pure, so the rule is
 * judged apart from the store. Evidence is in the order it was written, oldest first.
 *
 * A send-back as the newest acceptance row means the last pass wrote nothing, so it counts as unread. A review
 * rejected at its limit keeps its Reject on the step: shipping it anyway never marks it approved.
 */
export function isVerified(input: {
  readonly criteria: readonly string[];
  readonly accepted: ReadonlySet<string>;
  readonly steps: readonly WorkstreamStep[];
  readonly evidence: readonly EvidenceDto[];
}): boolean {
  const gate = input.evidence.findLast((e) => e.kind === EvidenceKind.Gate);
  if (gate?.kind === EvidenceKind.Gate && gate.exitCode !== 0) return false;

  const reviewed = input.steps.filter((s) => REVIEWING.has(s.role));
  if (!reviewed.every((s) => s.result?.verdict === Verdict.Approve)) return false;

  const provable = provableCriteria(input.criteria);
  if (provable.length === 0) return true;

  const row = input.evidence.findLast((e) => e.kind === EvidenceKind.Acceptance);
  if (row?.kind !== EvidenceKind.Acceptance || row.detail === null || row.detail.sentBack)
    return false;
  const unproven = new Set(
    unprovenResults(row.detail.criteria, row.detail.reviewFollows ?? false).map((r) => r.criterion),
  );
  const results = new Map<string, AcceptanceCriterionResult>(
    row.detail.criteria.map((r) => [r.criterion, r]),
  );
  return provable.every((criterion) => {
    if (input.accepted.has(criterion)) return true;
    const found = results.get(criterion);
    return (
      found !== undefined &&
      found.verdict !== AcceptanceVerdict.Unread &&
      found.standing !== CriterionStanding.ProductCall &&
      !unproven.has(criterion)
    );
  });
}

/** Whether the run's change reads as verified now: its steps, evidence, the task's criteria and what was accepted. */
export function runVerified(db: DbReader, workstreamId: WorkstreamId): boolean {
  const row = getWorkstreamRow(db, workstreamId);
  return isVerified({
    criteria: getTask(db, row.taskId).acceptanceCriteria,
    accepted: acceptedCriteria(db, workstreamId),
    steps: row.steps,
    evidence: listEvidence(db, workstreamId),
  });
}

/**
 * The tasks carrying a run's open checks: its unproven-checks fix, the follow-up filed for findings a Review or QA
 * step shipped at its limit while its last verdict is Reject, and the acceptance follow-ups the builder sent
 * back. Empty when a product call is open (named, unaccepted, with no Send Back filed for it), which only the builder closes, and when the unproven fix is gone or
 * cancelled, which leaves the checks with no one.
 */
export function carriersOf(
  db: DbReader,
  workstreamId: WorkstreamId,
  chain: readonly (Pick<TaskDto, 'acceptanceCriteria'> & {
    readonly id: TaskId;
    readonly status: TaskStatus;
  })[],
): TaskId[] {
  const row = getWorkstreamRow(db, workstreamId);
  const ids = new Set<TaskId>();
  const sentBack = chain.filter((t) => isAcceptanceFollowUpOf(db, t.id, row.taskId));

  // A product call is open while the task still names it, the builder has not accepted it, and no follow-up
  // was sent back for it (Change It files one).
  const named = new Set(getTask(db, row.taskId).acceptanceCriteria);
  const accepted = acceptedCriteria(db, workstreamId);
  const acceptance = newestEvidenceOfKind(db, workstreamId, EvidenceKind.Acceptance);
  const calls =
    acceptance?.kind === EvidenceKind.Acceptance
      ? (acceptance.detail?.criteria ?? []).filter(
          (c) =>
            c.standing === CriterionStanding.ProductCall &&
            named.has(c.criterion) &&
            !accepted.has(c.criterion),
        )
      : [];
  if (calls.some((c) => !sentBack.some((t) => t.acceptanceCriteria.includes(c.criterion))))
    return [];

  const unproven = unprovenFollowUpOf(db, workstreamId);
  if (unproven !== null) {
    const fix = chain.find((t) => t.id === unproven.taskId);
    if (fix === undefined || fix.status === TaskStatus.Cancelled) return [];
    ids.add(fix.id);
  }
  for (const step of row.steps) {
    if (REVIEWING.has(step.role) && step.result?.verdict === Verdict.Reject && step.shippedAtLimit)
      ids.add(step.shippedAtLimit.followUpTaskId);
  }
  for (const t of sentBack) ids.add(t.id);
  return [...ids];
}

/** One task of an issue's follow-up chain, as the chain's rule reads it. */
export interface ChainTask {
  readonly status: TaskStatus;
  /** When the task's newest finished run's change was out; null when it has not landed. */
  readonly landedAt: string | null;
  /** Whether that run read as verified. */
  readonly verified: boolean;
  readonly id: TaskId;
  /** The tasks that carry this one's open checks: the fix, retry-limit or Send Back follow-ups filed for them. */
  readonly carriers: readonly TaskId[];
}

/**
 * Whether the chain landed verified: something landed, nothing is still open, the newest landing is verified, and
 * every landing that is not has a live carrier of its open checks, not merely a later task. A cancelled task counts
 * for nothing: it neither lands nor follows.
 */
export function chainVerified(chain: readonly ChainTask[]): boolean {
  const live = chain.filter((t) => t.status !== TaskStatus.Cancelled);
  if (live.some((t) => t.status === TaskStatus.Open)) return false;
  const liveIds = new Set(live.map((t) => t.id));
  const landed = live.filter((t) => t.landedAt !== null);
  const newest = landed.reduce<ChainTask | null>(
    (best, t) => (best === null || (t.landedAt ?? '') >= (best.landedAt ?? '') ? t : best),
    null,
  );
  if (!newest?.verified) return false;
  return landed.every((t) => t.verified || t.carriers.some((id) => liveIds.has(id)));
}
