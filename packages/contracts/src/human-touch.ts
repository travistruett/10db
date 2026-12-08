import { z } from 'zod';

/**
 * The title every failed-run card starts with. The failure card is a flag with no kind of its
 * own, so the human-touch count tells it from other flags by this prefix.
 */
export const WORKSTREAM_FAILED_TITLE_PREFIX = 'Task failed: ';

/** The prefix cards raised before the title was reworded still carry; they stay open until answered. */
const LEGACY_FAILED_TITLE_PREFIX = 'Workstream failed: ';

/** Whether a card's title is a failed-run card's, under the current prefix or the one it replaced. */
export function isFailedRunTitle(title: string): boolean {
  return (
    title.startsWith(WORKSTREAM_FAILED_TITLE_PREFIX) || title.startsWith(LEGACY_FAILED_TITLE_PREFIX)
  );
}

/** A failed-run card's title without its prefix, or the title as it is when it has none. */
export function failedRunSubject(title: string): string {
  for (const prefix of [WORKSTREAM_FAILED_TITLE_PREFIX, LEGACY_FAILED_TITLE_PREFIX]) {
    if (title.startsWith(prefix)) return title.slice(prefix.length);
  }
  return title;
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
