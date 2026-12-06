import { ConflictError, WorkstreamId, type InboxAnswer, type InboxItemDto } from '@10db/contracts';
import type { WriteContext } from '@10db/db';
import { HELD_RUN_DETAIL, HeldChoice } from './branch-hold';
import type { AfterCommit, Runner } from './runner';

/**
 * The answer to a held run's card (`raiseHeldCard`), applied in the answer's write: Run These Now and Send
 * Back release the run (`Runner.releaseHeld`), Cancel the Task stops it once the answer has committed. A card
 * of another kind returns undefined and is left to its own handlers.
 */
export function applyHeldAnswer(
  runner: Pick<Runner, 'releaseHeld' | 'cancel'>,
  ctx: WriteContext,
  item: InboxItemDto,
  answer: InboxAnswer,
): AfterCommit | undefined {
  // The detail is JSON read back from the database: a boundary, so parse it.
  const run = WorkstreamId.safeParse(item.detail?.[HELD_RUN_DETAIL]);
  if (!run.success) return undefined;
  switch (answer.choice) {
    case HeldChoice.RunTheseNow:
      return runner.releaseHeld(ctx, run.data, { kind: 'approved' });
    case HeldChoice.SendBack: {
      const note = answer.note?.trim() ?? '';
      if (note === '') throw new ConflictError('Say what the run should do instead');
      return runner.releaseHeld(ctx, run.data, { kind: 'note', note });
    }
    case HeldChoice.Cancel:
      return () => {
        void runner.cancel(run.data);
      };
    default:
      throw new ConflictError(`"${answer.choice}" is not an answer to this card`);
  }
}
