import { JudgeOutcome } from '@10db/contracts';
import type { AssessRequest } from './judge';

/**
 * Reads a yes/no decision at its floor: `yes` when its probability reaches it, else `no` with the rest of
 * the probability as its confidence. An unanswered question is no evidence either way.
 */
export const yesNoReading =
  (
    yes: string,
    no: string,
    probabilityOf: (probabilities: Readonly<Record<string, number>>) => number = (p) =>
      p[yes] ?? 0.5,
  ): AssessRequest['read'] =>
  (probabilities, floor) => {
    const p = probabilityOf(probabilities);
    if (p >= floor) return { answer: yes, confidence: p, outcome: JudgeOutcome.Acted };
    return {
      answer: no,
      confidence: 1 - p,
      outcome: 1 - p >= floor ? JudgeOutcome.Acted : JudgeOutcome.BelowFloor,
    };
  };
