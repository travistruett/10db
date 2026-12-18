import {
  AcceptanceVerdict,
  asksForMeasurement,
  checklistTextOf,
  CriterionClass,
  CriterionStanding,
  DeferredProof,
  deferredProof,
  MeasurementKind,
  measurementOf,
  NOT_MET_NOTE,
  OWNED_MEASURE_NOTE,
  ownedMeasureOf,
  type OwnedScope,
  UNCLEAR_NOTE,
  UNREAD_NOTE,
  type AcceptanceCriterionResult,
} from '@10db/contracts';
import { placeCriterion } from './place';

/** Under one half a criterion could read both met and not met at once. */
const FLOOR_MIN = 0.5;

const ACCEPTED_NOTE = 'accepted by the builder';

/** What `unasked` says when the check saw only a likelihood of unrequested behaviour, never what it is. */
export const UNASKED_NO_DETAIL = "The change may do something the task didn't ask for.";

/**
 * What a card says the change may do beyond the task, or null when the reading carries no description (a card
 * line with nothing after the colon is noise). A stored reading may still end in its score, "(0.97)".
 */
export function unaskedDescription(unasked: string | null): string | null {
  if (unasked === null) return null;
  const text = unasked.replace(/\s*\(\d(?:\.\d+)?\)(?=\.?$)/, '').trim();
  const bare = (t: string): string => t.replace(/\.$/, '');
  return text === '' || bare(text) === bare(UNASKED_NO_DETAIL) ? null : text;
}

type Probabilities = Readonly<Record<string, number>> | null;

const clamped = (floor: number): number => Math.max(floor, FLOOR_MIN);

/**
 * The criteria the second call is asked about: every one the builder hasn't accepted that the first call did not
 * read as met. With no first answer (a fallback) that is every one not accepted.
 */
export function secondQuestions(
  criteria: readonly string[],
  accepted: ReadonlySet<string>,
  first: Probabilities,
  floor: number,
): string[] {
  const f = clamped(floor);
  return criteria.filter((criterion) => {
    if (accepted.has(criterion)) return false;
    const p = first?.[criterion];
    return p === undefined || p < f;
  });
}

function result(
  criterion: string,
  verdict: AcceptanceVerdict,
  note: string,
  standing?: CriterionStanding,
): AcceptanceCriterionResult {
  return standing === undefined
    ? { criterion, verdict, note }
    : { criterion, verdict, note, standing };
}

/** The most characters of a lane's own reason that a note carries. */
const REASON_CAP = 300;

/**
 * Why a criterion that asks for a measurement can't read as met, or null when `report` records its values, method
 * and place (or it asks for none): the note it reads not met with.
 */
function unmeasuredNote(criterion: string, report: string | null): string | null {
  if (!asksForMeasurement(criterion)) return null;
  const record = measurementOf(report ?? '', criterion);
  if (record === null) return 'no measured value is recorded, with its method and where it ran';
  switch (record.kind) {
    case MeasurementKind.Measured:
      return null;
    case MeasurementKind.NotMeasured:
      return `not measured: ${record.reason.replace(/\s+/g, ' ').slice(0, REASON_CAP)}`;
    case MeasurementKind.Incomplete:
      return `the measurement's record lacks ${record.missing.join(', ')}`;
  }
}

/**
 * Each criterion's verdict and, where it is neither sent back nor counted unproven, its standing. The first call
 * settles a criterion only as met; the second reads the rest: met at or above its floor, not met at or below one
 * minus it, unclear between. A criterion reads not met only when the second call also found the change enough to
 * judge it either way (`judgeable` at its floor, or not asked): a result 10db didn't see can't be not met. A call
 * that gave no answer leaves what it was asked unread.
 *
 * Standing, first match for a criterion that is not accepted, not asked and not met:
 * - it matches the unprovable pattern table: unprovable, whatever the judge said;
 * - unclear because it can't be judged from the change, and the builder at a desk couldn't judge it better
 *   (`desk` at or under one minus the floor): unprovable;
 * - unclear, and settling it needs the builder's product call (`product` at the floor): a product call.
 * A missing `desk` or `product` answer sets nothing.
 *
 * Before any of that, a criterion 10db can time at landing (`ownedMeasureOf`: the gate's own duration, or a phase of its last check)
 * reads unread: 10db times it then. A criterion that asks for another measurement and is not accepted reads not met, whatever the
 * judge said, unless the build's report records its values, method and place.
 */
export function readAcceptance(input: {
  criteria: readonly string[];
  accepted: ReadonlySet<string>;
  first: Probabilities;
  second: Probabilities;
  /** The second call's answers to whether each criterion can be judged from the change; null when not asked. */
  judgeable: Probabilities;
  /** Whether the builder at their desk could judge each criterion better than a lane; null when not asked. */
  desk: Probabilities;
  /** Whether settling each criterion needs a product or taste call only the builder makes; null when not asked. */
  product: Probabilities;
  /**
   * Whether a change to this repository's files can make each criterion true; null when not asked. Read only for
   * a criterion no table places: a confident no places it outside the repository.
   */
  repo?: Probabilities;
  firstFloor: number;
  secondFloor: number;
  /**
   * The build's report of this attempt, which holds each measurement criterion to its numbers; null reads the
   * judge's answers alone, as the judge log records them.
   */
  measurements: {
    readonly report: string | null;
    /** What 10db can time at landing in the project; null when nothing, so no measurement is owned. */
    readonly ownedScope: OwnedScope | null;
  } | null;
}): AcceptanceCriterionResult[] {
  const f2 = clamped(input.secondFloor);
  const asked = new Set(
    secondQuestions(input.criteria, input.accepted, input.first, input.firstFloor),
  );
  const read = (criterion: string): AcceptanceCriterionResult => {
    if (input.accepted.has(criterion))
      return result(criterion, AcceptanceVerdict.Met, ACCEPTED_NOTE);
    // A duration of the landing's own check is timed by 10db when the change lands, so no lane or judge reads it.
    if (
      input.measurements !== null &&
      ownedMeasureOf(criterion, input.measurements.ownedScope) !== null
    )
      return result(criterion, AcceptanceVerdict.Unread, OWNED_MEASURE_NOTE);
    const unmeasured =
      input.measurements === null ? null : unmeasuredNote(criterion, input.measurements.report);
    if (unmeasured !== null) {
      const standing = unprovableByPattern(criterion);
      return result(criterion, AcceptanceVerdict.NotMet, unmeasured, standing);
    }
    if (!asked.has(criterion)) {
      return result(criterion, AcceptanceVerdict.Met, 'read as met');
    }
    const p = input.second?.[criterion];
    if (p === undefined) {
      const standing = unprovableByPattern(criterion);
      return result(criterion, AcceptanceVerdict.Unread, UNREAD_NOTE, standing);
    }
    // 1 − p is compared to the floor, so a probability of exactly 1 − f is read as not met in floating point.
    if (p >= f2) return result(criterion, AcceptanceVerdict.Met, 'read as met');
    const pattern = unprovableByPattern(criterion);
    if (1 - p >= f2) {
      const j = input.judgeable?.[criterion];
      if (j !== undefined && j < f2) {
        const desk = input.desk?.[criterion];
        const standing =
          pattern ??
          (desk !== undefined && desk <= 1 - f2 ? CriterionStanding.Unprovable : undefined);
        return result(
          criterion,
          AcceptanceVerdict.Unclear,
          "can't be judged from the change",
          standing ?? productStanding(input.product, criterion, f2),
        );
      }
      return result(criterion, AcceptanceVerdict.NotMet, NOT_MET_NOTE, pattern);
    }
    return result(
      criterion,
      AcceptanceVerdict.Unclear,
      UNCLEAR_NOTE,
      pattern ?? productStanding(input.product, criterion, f2),
    );
  };
  return input.criteria.map((criterion) =>
    placed(read(criterion), input.repo?.[criterion], f2, input.measurements?.report ?? null),
  );
}

/**
 * `r` with the class that settles it when it is open: the closed tables first, then the judge's repository answer
 * (a confident no, for a criterion no table places). A criterion no answer places is left as code. The checklist
 * text the lane drafted rides along for a class that goes on the checklist.
 */
function placed(
  r: AcceptanceCriterionResult,
  repo: number | undefined,
  floor: number,
  report: string | null,
): AcceptanceCriterionResult {
  if (r.verdict !== AcceptanceVerdict.NotMet && r.verdict !== AcceptanceVerdict.Unclear) return r;
  const byTable = placeCriterion(r.criterion);
  const placedClass =
    byTable ??
    (deferredProof(r.criterion) === null && repo !== undefined && 1 - repo >= floor
      ? CriterionClass.Outside
      : null);
  if (placedClass === null) return r;
  const drafted =
    placedClass === CriterionClass.Void || report === null
      ? null
      : checklistTextOf(report, r.criterion);
  return drafted === null ? { ...r, class: placedClass } : { ...r, class: placedClass, drafted };
}

function unprovableByPattern(criterion: string): CriterionStanding | undefined {
  return deferredProof(criterion) === DeferredProof.Unprovable
    ? CriterionStanding.Unprovable
    : undefined;
}

/**
 * Whether a criterion is never a card: one left to the pull request's checks or to later, or one only the builder
 * can try. Those become a deferred notice or a checklist step, so no product call is asked about them.
 */
export function builderOnlyOrDeferred(criterion: string): boolean {
  return deferredProof(criterion) !== null || placeCriterion(criterion) !== null;
}

function productStanding(
  product: Probabilities,
  criterion: string,
  floor: number,
): CriterionStanding | undefined {
  if (builderOnlyOrDeferred(criterion)) return undefined;
  const p = product?.[criterion];
  return p !== undefined && p >= floor ? CriterionStanding.ProductCall : undefined;
}

export const AcceptanceMove = {
  GoOn: 'go_on',
  SendBack: 'send_back',
  GoOnUnproven: 'go_on_unproven',
} as const;
export type AcceptanceMove = (typeof AcceptanceMove)[keyof typeof AcceptanceMove];

/**
 * The results that are unproven: not met, or unclear where no Review follows to read it (a Review reads an
 * unclear criterion itself). Unread never counts: the call that would have read it gave no answer. Never counted:
 * - a criterion left to the pull request's checks or to later (`deferredProof`): no round and no builder can prove
 *   it before the merge;
 * - one with a standing (unprovable, or a product call that is asked at once);
 * - one the tables or the judge place anywhere but in this repository's code (`placeCriterion`, the result's own
 *   `class`): the builder's goes on the checklist when the change lands, one proved outside the checkout goes there
 *   too, and a process is void.
 */
export function unprovenResults(
  results: readonly AcceptanceCriterionResult[],
  reviewFollows: boolean,
): AcceptanceCriterionResult[] {
  return results.filter(
    (r) =>
      deferredProof(r.criterion) === null &&
      r.standing === undefined &&
      (r.class ?? placeCriterion(r.criterion) ?? CriterionClass.Code) === CriterionClass.Code &&
      (r.verdict === AcceptanceVerdict.NotMet ||
        (r.verdict === AcceptanceVerdict.Unclear && !reviewFollows)),
  );
}

/**
 * What the run does next. An unproven criterion goes back for proof while the fix budget lasts; at the limit the
 * run goes on and the landed sweep files what is still open. Nothing here raises a card or accepts a criterion.
 * Every unproven result can be proved by a session, so any of them is worth a round.
 */
export function acceptanceMove(input: {
  results: readonly AcceptanceCriterionResult[];
  reviewFollows: boolean;
  atLimit: boolean;
}): AcceptanceMove {
  if (unprovenResults(input.results, input.reviewFollows).length === 0) return AcceptanceMove.GoOn;
  return input.atLimit ? AcceptanceMove.GoOnUnproven : AcceptanceMove.SendBack;
}

/** The results whose standing is a product call: the builder is asked, the run is never sent back for them. */
export function productCalls(
  results: readonly AcceptanceCriterionResult[],
): AcceptanceCriterionResult[] {
  return results.filter((r) => r.standing === CriterionStanding.ProductCall);
}
