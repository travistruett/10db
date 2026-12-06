import {
  ConflictError,
  WorkstreamId,
  WorkstreamState as S,
  type InboxAnswer,
  type InboxItemDto,
} from '@10db/contracts';
import { getWorkstreamRow, type WriteContext } from '@10db/db';
import type { Logger } from '../log';
import { HELD_RUN_DETAIL, HeldChoice } from './branch-hold';
import type { AfterCommit, Runner } from './runner';

/**
 * The answer to a held run's card (`raiseHeldCard`), applied in the answer's write: Run These Now and Send
 * Back release the run (`Runner.releaseHeld`), Cancel the Task stops it once the answer has committed. A card
 * of another kind returns undefined and is left to its own handlers. Only the card the run waits on now
 * answers for it, and without a runner (the daemon is still starting) the answer is refused, the card
 * staying open.
 */
export function applyHeldAnswer(
  runner: Pick<Runner, 'releaseHeld' | 'cancel'> | null,
  ctx: WriteContext,
  item: InboxItemDto,
  answer: InboxAnswer,
  logger: Pick<Logger, 'warn'>,
): AfterCommit | undefined {
  // The detail is JSON read back from the database: a boundary, so parse it.
  const run = WorkstreamId.safeParse(item.detail?.[HELD_RUN_DETAIL]);
  if (!run.success) return undefined;
  if (runner === null) throw new ConflictError('10db is still starting: answer again in a moment');
  const row = getWorkstreamRow(ctx.tx, run.data);
  if (row.state !== S.Held || row.nextAction.kind !== 'held' || row.nextAction.inboxId !== item.id)
    throw new ConflictError('This card is not the one the run waits on now');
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
        runner.cancel(run.data).catch((error: unknown) => {
          logger.warn(
            { workstreamId: run.data, err: error instanceof Error ? error.message : String(error) },
            'a held run could not be cancelled',
          );
        });
      };
    default:
      throw new ConflictError(`"${answer.choice}" is not an answer to this card`);
  }
}
