import { z } from 'zod';

/** The failed installs since the last one that took: how many, and when the first one failed. */
export const SELF_UPDATE_FAILURES_KEY = 'self_update.failures';

/** Failed installs in a row after which a failed update asks the builder. */
export const FAILED_INSTALLS_BEFORE_ASKING = 3;

/** How long without a successful install, from the first failure, before a failed update asks the builder. */
export const NO_INSTALL_BEFORE_ASKING_MS = 24 * 60 * 60_000;

const FailureStreak = z.object({
  count: z.number().int().positive(),
  since: z.number(),
});
export type FailureStreak = z.infer<typeof FailureStreak>;

/** The streak a failure at `now` makes, given what the setting held (a value read back from the database). */
export function extendStreak(stored: unknown, now: number): FailureStreak {
  const parsed = FailureStreak.safeParse(stored);
  return parsed.success
    ? { count: parsed.data.count + 1, since: parsed.data.since }
    : { count: 1, since: now };
}

/** Whether the streak has run long enough, or often enough, that the builder is the one who can end it. */
export function streakAsks(streak: FailureStreak, now: number): boolean {
  return (
    streak.count >= FAILED_INSTALLS_BEFORE_ASKING ||
    now - streak.since >= NO_INSTALL_BEFORE_ASKING_MS
  );
}
