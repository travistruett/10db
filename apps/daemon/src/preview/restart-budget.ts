// Decision 2026-11-11-10db-runs-the-preview-while-a-pass-is-open: a preview that exits while it is
// wanted is started again, but a command that keeps dying is left stopped rather than spun.

/** How far back exits count against a preview. */
export const RESTART_WINDOW_MS = 10 * 60_000;
/** How many exits in the window are started again. */
export const RESTARTS_IN_WINDOW = 3;

/** The pause before each try to start an app again: the last leaves Docker time to come up after a login. */
export const AGAIN_AFTER_MS = [2_000, 30_000, 120_000] as const;

/** The pause before each further check of a first page that failed: every app starts at once after an update. */
export const CHECK_AGAIN_AFTER_MS = [30_000, 120_000] as const;

/** Whether a preview whose exits (epoch ms, the latest included) are these is started again. */
export function restartsLeft(exits: readonly number[], now: number): boolean {
  return exits.filter((at) => now - at <= RESTART_WINDOW_MS).length <= RESTARTS_IN_WINDOW;
}
