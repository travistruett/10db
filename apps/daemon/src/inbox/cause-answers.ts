import { InboxKind, type InboxAnswer, type InboxItemDto, type ProjectId } from '@10db/contracts';
import type { WriteContext } from '@10db/db';
import { z } from 'zod';
import {
  CAUSE_CARD,
  closeCause,
  ProjectCause,
  ProjectCauseAnswer,
  projectCauseKey,
} from './project-cause';

export interface CauseAnswers {
  /**
   * Acts on an answer to a project's cause card in the answer's own write: every answer closes the cause (a
   * fault that persists reopens it, unpushed, within a day). Answers the work to do once the answer is
   * committed: Run Gate Again ends the wait of the project's held gates. A card that is not a cause is left alone.
   */
  onAnswerInWrite(
    ctx: WriteContext,
    item: InboxItemDto,
    answer: InboxAnswer,
  ): (() => void) | undefined;
}

/** What the daemon does for a cause card's answers that is not a write. */
export function createCauseAnswers(deps: {
  /** Ends the wait of each held gate of the project; the runner's `releaseHeldGates`. */
  readonly releaseHeldGates: (projectId: ProjectId) => number;
}): CauseAnswers {
  return {
    onAnswerInWrite(ctx, item, answer) {
      if (item.kind !== InboxKind.Flag) return undefined;
      // The detail is JSON read back from the database: a boundary, so parse it.
      const parsed = z.enum(ProjectCause).safeParse(item.detail?.[CAUSE_CARD]);
      if (!parsed.success) return undefined;
      closeCause(
        ctx,
        item.projectId,
        projectCauseKey(parsed.data, item.projectId),
        `The builder answered: ${answer.choice}`,
      );
      if (
        parsed.data === ProjectCause.GateCrash &&
        answer.choice === ProjectCauseAnswer.RunGateAgain
      )
        return () => {
          deps.releaseHeldGates(item.projectId);
        };
      return undefined;
    },
  };
}
