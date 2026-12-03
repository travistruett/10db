import { InboxKind, type InboxAnswer, type InboxItemDto, type ProjectId } from '@10db/contracts';
import type { WriteContext } from '@10db/db';
import { closeGateCrashCause, GATE_CRASH_CARD, GateCrashAnswer } from './gate-crash-cause';

interface GateCrashAnswers {
  /**
   * Acts on an answer to a project's gate-crash card in the answer's own write: every answer closes the card
   * (a fault that persists reopens it, unpushed, within a day). Answers the work to do once the answer is
   * committed: Run Gate Again ends the wait of the project's held gates. Any other card is left alone.
   */
  onAnswerInWrite(
    ctx: WriteContext,
    item: InboxItemDto,
    answer: InboxAnswer,
  ): (() => void) | undefined;
}

/** What the daemon does for a gate-crash card's answers that is not a write. */
export function createGateCrashAnswers(deps: {
  /** Ends the wait of each held gate of the project; the runner's `releaseHeldGates`. */
  readonly releaseHeldGates: (projectId: ProjectId) => number;
}): GateCrashAnswers {
  return {
    onAnswerInWrite(ctx, item, answer) {
      if (item.kind !== InboxKind.Flag) return undefined;
      if (item.detail?.[GATE_CRASH_CARD] !== true) return undefined;
      closeGateCrashCause(ctx, item.projectId, `The builder answered: ${answer.choice}`);
      if (answer.choice !== GateCrashAnswer.RunGateAgain) return undefined;
      return () => {
        deps.releaseHeldGates(item.projectId);
      };
    },
  };
}
