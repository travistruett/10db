import type { Logger } from '../log';

/** At most one warning of each kind about a child's output in this long. */
const WARN_WINDOW_MS = 10_000;

/** Logs `message` at most once a window, with how many were held back meanwhile. */
export function rateLimitedWarn(logger: Logger, message: string): (fields: object) => void {
  let last = -Infinity;
  let held = 0;
  return (fields) => {
    const now = Date.now();
    if (now - last < WARN_WINDOW_MS) {
      held += 1;
      return;
    }
    last = now;
    logger.warn({ ...fields, heldBack: held }, message);
    held = 0;
  };
}
