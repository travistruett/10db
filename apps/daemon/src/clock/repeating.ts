import type { Clock, Timer } from './index';

/**
 * Runs `run` every `ms`, each wait counted from the end of the run before it, between `start` and
 * `stop`. `run` catches its own errors: one it throws ends the repeat.
 */
export function repeating(
  clock: Clock,
  ms: number,
  run: () => void,
): { start(): void; stop(): void } {
  let timer: Timer | null = null;
  let started = false;
  function loop(): void {
    run();
    if (started) timer = clock.setTimeout(loop, ms);
  }
  return {
    start() {
      started = true;
      timer ??= clock.setTimeout(loop, ms);
    },
    stop() {
      started = false;
      timer?.cancel();
      timer = null;
    },
  };
}
