import {
  asksForMeasurement,
  CriterionPhase,
  CriterionVerifier,
  DeferredProof,
  deferredProof,
  type CriterionMark,
} from '@10db/contracts';
import { proofNeedsHands } from './hands';

/** What the project can do about a criterion: read a pull request's checks, ask the judge. */
export interface VerifierCapabilities {
  readonly pullRequestChecks: boolean;
  readonly judgeReady: boolean;
}

/** The most characters a mark's `why` may carry. */
const WHY_CAP = 200;

const clip = (text: string): string =>
  text.length <= WHY_CAP ? text : `${text.slice(0, WHY_CAP - 1)}…`;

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
  // No measure is owned by 10db yet, so a measurement is always the lane's to record and the judge's to read.
  if (asksForMeasurement(criterion))
    return mark(
      criterion,
      CriterionVerifier.Judge,
      CriterionPhase.Run,
      "the lane records the measurement; 10db's judge reads it",
      'rules',
    );
  const hands = proofNeedsHands(criterion);
  if (hands !== null)
    return mark(
      criterion,
      CriterionVerifier.Builder,
      CriterionPhase.AfterLanding,
      `on the QA checklist: ${hands}`,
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
