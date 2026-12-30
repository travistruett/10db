import {
  asksForMeasurement,
  CriterionClass,
  criterionClassByTable,
  CriterionPhase,
  CriterionVerifier,
  DeferredProof,
  deferredProof,
  NO_JUDGE_WHY,
  NOT_CLASSIFIED_YET,
  ownedMeasureOf,
  type OwnedScope,
  UNREAD_DURING_RUN_WHY,
  type CriterionMark,
  clipText,
} from '@10db/contracts';
import { onlyBuilderBecause, proofNeedsHands } from './hands';

/** What the project can do about a criterion: read a pull request's checks, ask the judge. */
export interface VerifierCapabilities {
  readonly pullRequestChecks: boolean;
  readonly judgeReady: boolean;
  /** What 10db can time at landing in the project; null when nothing. */
  readonly ownedScope: OwnedScope | null;
}

const WHY_CAP = 200;

const clip = (text: string): string => clipText(text, WHY_CAP);

function mark(
  criterion: string,
  verifier: CriterionVerifier,
  phase: CriterionPhase,
  why: string,
  by: CriterionMark['by'],
): CriterionMark {
  return { criterion, verifier, phase, why: clip(why), by };
}

/**
 * Who checks a criterion and when, decided by the closed pattern tables alone: the first matching row wins. Null when
 * no rule places it, and the judge reads it. A mark is advice; nothing waits on it.
 */
export function markByRules(criterion: string, caps: VerifierCapabilities): CriterionMark | null {
  const deferred = deferredProof(criterion);
  if (deferred === DeferredProof.PullRequestChecks)
    return caps.pullRequestChecks
      ? mark(
          criterion,
          CriterionVerifier.PullRequestChecks,
          CriterionPhase.Landing,
          "10db reads the pull request's checks",
          'rules',
        )
      : mark(
          criterion,
          CriterionVerifier.Builder,
          CriterionPhase.AfterLanding,
          'this project has no pull request checks',
          'rules',
        );
  if (deferred === DeferredProof.Later)
    return mark(
      criterion,
      CriterionVerifier.Builder,
      CriterionPhase.AfterLanding,
      'a dated reminder on the task: you check it later',
      'rules',
    );
  if (deferred === DeferredProof.Unprovable)
    return mark(
      criterion,
      CriterionVerifier.Nobody,
      CriterionPhase.AfterLanding,
      'recorded as unproven',
      'rules',
    );
  if (ownedMeasureOf(criterion, caps.ownedScope) !== null)
    return mark(
      criterion,
      CriterionVerifier.TenDbMeasures,
      CriterionPhase.Landing,
      "10db times the landing's check itself when the change lands",
      'rules',
    );
  // Any other measurement is the lane's to record and the judge's to read.
  if (asksForMeasurement(criterion))
    return mark(
      criterion,
      CriterionVerifier.Judge,
      CriterionPhase.Run,
      "the lane records the measurement; 10db's judge reads it",
      'rules',
    );
  const hands = proofNeedsHands(criterion);
  if (hands !== null && onlyBuilderBecause(criterion) === null)
    return mark(
      criterion,
      CriterionVerifier.Agent,
      CriterionPhase.Run,
      'an agent tries it; it goes on your QA checklist only if none could',
      'rules',
    );
  if (hands !== null)
    return mark(
      criterion,
      CriterionVerifier.Builder,
      CriterionPhase.AfterLanding,
      `on the QA checklist: ${hands}`,
      'rules',
    );
  const byTable = criterionClassByTable(criterion);
  if (byTable === CriterionClass.Void)
    return mark(
      criterion,
      CriterionVerifier.Nobody,
      CriterionPhase.Run,
      'void: it only names a process 10db runs itself',
      'rules',
    );
  if (byTable === CriterionClass.Outside)
    return mark(
      criterion,
      CriterionVerifier.Builder,
      CriterionPhase.AfterLanding,
      'on the QA checklist: its proof lives outside this repository',
      'rules',
    );
  return null;
}

/** The judge's probabilities of yes for one criterion; a missing answer is left out. */
export interface CriterionReading {
  readonly judgeable?: number;
  readonly desk?: number;
  readonly product?: number;
}

/**
 * Who checks a criterion no rule placed, from the judge's three answers at `floor`. A missing or unsure answer
 * leaves it to the judge during the run.
 */
export function markByJudge(criterion: string, p: CriterionReading, floor: number): CriterionMark {
  if (p.product !== undefined && p.product >= floor)
    return mark(
      criterion,
      CriterionVerifier.Builder,
      CriterionPhase.Run,
      'a product call: 10db asks during the run, never waits',
      'judge',
    );
  if (p.desk !== undefined && p.desk >= floor && p.judgeable !== undefined && p.judgeable < floor)
    return mark(
      criterion,
      CriterionVerifier.Builder,
      CriterionPhase.AfterLanding,
      'better judged at your desk than from the change',
      'judge',
    );
  return mark(
    criterion,
    CriterionVerifier.Judge,
    CriterionPhase.Run,
    "10db's judge reads the change against it during the run",
    'judge',
  );
}

const noJudgeMark = (criterion: string): CriterionMark =>
  mark(criterion, CriterionVerifier.Builder, CriterionPhase.AfterLanding, NO_JUDGE_WHY, 'rules');

const unreadMark = (criterion: string): CriterionMark =>
  mark(criterion, CriterionVerifier.Judge, CriterionPhase.Run, NOT_CLASSIFIED_YET, 'rules');

const sameMark = (a: CriterionMark, b: CriterionMark): boolean =>
  a.verifier === b.verifier && a.phase === b.phase && a.why === b.why && a.by === b.by;

/**
 * The marks of a task's criteria as they stand with `caps`, for the launch to write: a rule mark is made again, a
 * criterion with no mark gets one, a mark of a criterion the task no longer has is dropped, and the judge's reading
 * stands only while a judge is ready. With none, such a criterion is the builder's to read; when one is ready again it
 * waits to be read ("not classified yet"). `changed` is each mark that is new or differs from what it was.
 */
export function revalidateMarks(
  marks: readonly CriterionMark[],
  criteria: readonly string[],
  caps: VerifierCapabilities,
): { readonly marks: CriterionMark[]; readonly changed: CriterionMark[] } {
  const was = new Map(marks.map((m) => [m.criterion, m]));
  const next: CriterionMark[] = [];
  const changed: CriterionMark[] = [];
  for (const criterion of new Set(criteria)) {
    const before = was.get(criterion);
    const placed = markByRules(criterion, caps);
    let now: CriterionMark;
    if (placed !== null) now = placed;
    else if (!caps.judgeReady) now = noJudgeMark(criterion);
    else if (
      before === undefined ||
      before.why === NO_JUDGE_WHY ||
      before.why === UNREAD_DURING_RUN_WHY
    )
      now = unreadMark(criterion);
    else now = before;
    next.push(now);
    if (before === undefined || !sameMark(before, now)) changed.push(now);
  }
  return { marks: next, changed };
}
