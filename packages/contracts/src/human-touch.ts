import { z } from 'zod';
import { CardType, isCardType } from './card-type';

/** Whether a card is a failed-run card: its marker, or the title of one raised before markers (`isCardType`). */
export function isFailedRunCard(card: {
  readonly title: string;
  readonly detail?: Readonly<Record<string, unknown>> | null;
}): boolean {
  return isCardType(card, CardType.TaskFailed);
}

/** How many days, today included, the human-touch panel covers. */
export const HUMAN_TOUCH_DAYS = 14;

/**
 * One UTC day of how often a person was needed. The card counts are the day's inbox rows by kind;
 * a flag raised for a failed workstream counts under `workstreamFailed`, every other flag under `flag`.
 */
export const HumanTouchDayDto = z.object({
  /** The UTC day, `YYYY-MM-DD`. */
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  permission: z.int().nonnegative(),
  question: z.int().nonnegative(),
  workstreamFailed: z.int().nonnegative(),
  flag: z.int().nonnegative(),
  proposal: z.int().nonnegative(),
  review: z.int().nonnegative(),
  check: z.int().nonnegative(),
  plan: z.int().nonnegative(),
  moveReport: z.int().nonnegative(),
  acceptance: z.int().nonnegative(),
  watchpoint: z.int().nonnegative(),
  /** Every card raised that day: the sum of the kinds above. */
  cards: z.int().nonnegative(),
  /** Questions 10db answered from a recorded decision that day: they needed nobody, so no other count has them. */
  fromRecords: z.int().nonnegative().default(0),
  /** Tasks with a session running at some point of the day. */
  tasksRan: z.int().nonnegative(),
  /** `cards` over `tasksRan`; null when no task ran. */
  cardsPerTask: z.number().nonnegative().nullable(),
  /**
   * Minutes work waited on an answer: the time a card was open while the workstream it targets was
   * waiting on a person. A card answered while the task kept running adds none. Time a failed run
   * waited on its failure card is `failedMinutes`, not this.
   */
  waitingMinutes: z.number().nonnegative(),
  /**
   * Minutes a failed run waited for a person to retry it: the time a workstream-failure card was open
   * while the workstream it targets was FAILED. Not part of `waitingMinutes`.
   */
  failedMinutes: z.number().nonnegative(),
});
export type HumanTouchDayDto = z.infer<typeof HumanTouchDayDto>;

/** `GET /projects/:projectId/human-touch`: the last {@link HUMAN_TOUCH_DAYS} days, today first. */
export const HumanTouchDto = z.object({
  days: z.array(HumanTouchDayDto),
});
export type HumanTouchDto = z.infer<typeof HumanTouchDto>;
