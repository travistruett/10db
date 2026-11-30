import { TaskId, type InboxAnswer, type InboxItemDto } from '@10db/contracts';
import { insertRepeatFindingsTask, type WriteContext } from '@10db/db';
import { z } from 'zod';

/**
 * The `detail` key of the card: what each round of review found, so a later task that carries the same
 * findings closes it (`resolveCoveredFindingCards`) and Fix Them can file them.
 */
export const REPEAT_FINDINGS_DETAIL = 'findingsRepeat';

export const RepeatFindingsDetail = z.object({
  /** The task the findings started from: Fix Them files its task against it. */
  parentId: TaskId,
  /** The review's notes of every round, oldest first. */
  notes: z.array(z.string()),
  /** The step that rejected in each round, as `notes`: "review" or "QA". */
  roles: z.array(z.string()),
  /** The criterion `insertRetryLimitFollowUp` writes for each open finding, which a later task repeats to name it. */
  criteria: z.array(z.string()),
  /** The finding texts of each round, oldest first, for what each round changed. */
  rounds: z.array(z.array(z.string())).min(1),
});
export type RepeatFindingsDetail = z.infer<typeof RepeatFindingsDetail>;

export const RepeatFindingsChoice = { FixThem: 'Fix Them', LeaveThem: 'Leave Them' } as const;

/** Fix Them files one task for the open findings, with a criterion for each; Leave Them files nothing. */
export function applyRepeatFindingsAnswer(
  ctx: WriteContext,
  item: InboxItemDto,
  answer: Pick<InboxAnswer, 'choice'>,
): void {
  if (answer.choice !== RepeatFindingsChoice.FixThem) return;
  const detail = RepeatFindingsDetail.safeParse(item.detail?.[REPEAT_FINDINGS_DETAIL]);
  if (!detail.success) return;
  // A card whose detail can't be read files nothing and still closes.
  insertRepeatFindingsTask(
    ctx,
    detail.data.parentId,
    {
      role: detail.data.roles.at(-1) ?? 'review',
      // Only the latest round's: findings an earlier round raised and this one no longer has are fixed.
      notes: detail.data.notes.at(-1) ?? '',
    },
    detail.data.rounds.length + 2,
  );
}
