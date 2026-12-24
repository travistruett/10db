import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Clock, Timer } from '../clock';
import type { Logger } from '../log';
import type { WatchFn } from './watcher';

/** How often a file is written to see whether the system still delivers events for it. */
const PROBE_INTERVAL_MS = 30_000;
/** How long after a write its event may take before the probe counts it as missed. */
const PROBE_GRACE_MS = 15_000;
/** Consecutive missed probes before events count as stalled, so one slow event is not a stall. */
const MISSES_TO_STALL = 2;
/**
 * Consecutive missed probes before a stall is told: ten minutes of them, since nearly every stall ends by itself
 * sooner. Counted in probes and not on the clock, so a Mac that slept through the time tells nothing.
 */
const MISSES_TO_TELL = (10 * 60_000) / PROBE_INTERVAL_MS;
/** The file the probe writes, inside its own folder and never inside a lane's checkout. */
const PROBE_FILE = 'probe';

export interface FileEventProbe {
  /** Starts probing; does nothing when it already runs. */
  start(): void;
  /** Stops probing and closes its watch; with nothing watched, a stall no longer matters. */
  stop(): void;
  /** Whether events are stalled now. */
  isStalled(): boolean;
}

export interface FileEventProbeDeps {
  /** A folder the probe owns: its file is written and watched here. */
  readonly dir: string;
  readonly watch: WatchFn;
  readonly clock: Clock;
  readonly logger: Logger;
  /** Told once a stall has lasted `missesToTell` probes; `lastHeard` is the last time an event came (or when probing began). */
  readonly onStalled: (lastHeard: Date) => void;
  /**
   * Told when an event arrives after a stall (`stalledSince` is when events were last heard before it), and
   * once at the first event after `start` (`stalledSince` null), so a stall told before a restart is cleared.
   */
  readonly onHeard: (stalledSince: Date | null) => void;
  readonly intervalMs?: number;
  readonly graceMs?: number;
  readonly missesToStall?: number;
  readonly missesToTell?: number;
}

/**
 * Notices when the system stops delivering file events, which a recursive watch on macOS depends on
 * (FSEvents, served by one system daemon for every watcher). It writes a small file in a folder of its
 * own every `intervalMs` and listens for the event; `missesToStall` writes in a row with no event within
 * `graceMs` is a stall, and `missesToTell` in a row is one worth telling. Any event, even a late one, ends it.
 * Nothing is written in a checkout.
 */
export function createFileEventProbe(deps: FileEventProbeDeps): FileEventProbe {
  const intervalMs = deps.intervalMs ?? PROBE_INTERVAL_MS;
  const graceMs = deps.graceMs ?? PROBE_GRACE_MS;
  const missesToStall = deps.missesToStall ?? MISSES_TO_STALL;
  const missesToTell = deps.missesToTell ?? MISSES_TO_TELL;
  let handle: { close(): void } | null = null;
  let timer: Timer | null = null;
  let running = false;
  let stalled = false;
  let misses = 0;
  let announced = false;
  let lastHeard = deps.clock.now();
  let counter = 0;
  let heardCount = 0;

  const heard = (): void => {
    const was = stalled;
    const before = lastHeard;
    heardCount += 1;
    lastHeard = deps.clock.now();
    misses = 0;
    stalled = false;
    if (was) deps.onHeard(before);
    else if (!announced) deps.onHeard(null);
    announced = true;
  };

  const schedule = (fn: () => void, ms: number): void => {
    timer?.cancel();
    timer = deps.clock.setTimeout(fn, ms);
  };

  function write(): void {
    if (!running) return;
    const wrote = deps.clock.now().getTime();
    const mark = heardCount;
    try {
      writeFileSync(join(deps.dir, PROBE_FILE), `${String(++counter)}\n`);
    } catch (error) {
      // A folder that can't be written says nothing about events: try again at the next probe.
      deps.logger.warn({ err: String(error) }, 'could not write the file-event probe');
      schedule(write, intervalMs);
      return;
    }
    schedule(() => {
      if (!running) return;
      const late = deps.clock.now().getTime() - wrote > graceMs * 2;
      // The daemon was asleep or blocked for longer than the wait: its event is queued behind this timer.
      if (late) {
        schedule(write, intervalMs);
        return;
      }
      if (heardCount === mark) {
        misses += 1;
        if (misses >= missesToStall && !stalled) {
          stalled = true;
          deps.logger.warn(
            { lastHeard: lastHeard.toISOString() },
            'file events stopped arriving for the probe file',
          );
        }
        if (misses === missesToTell) deps.onStalled(lastHeard);
      }
      schedule(write, Math.max(0, intervalMs - graceMs));
    }, graceMs);
  }

  return {
    start() {
      if (running) return;
      mkdirSync(deps.dir, { recursive: true });
      try {
        handle = deps.watch(
          deps.dir,
          (rel) => {
            if (rel === PROBE_FILE) heard();
          },
          (error) => {
            deps.logger.warn({ err: error.message }, 'the file-event probe lost its watch');
          },
        );
      } catch (error) {
        deps.logger.warn({ err: String(error) }, 'could not watch for the file-event probe');
        return;
      }
      running = true;
      announced = false;
      lastHeard = deps.clock.now();
      misses = 0;
      write();
    },
    stop() {
      running = false;
      stalled = false;
      timer?.cancel();
      timer = null;
      handle?.close();
      handle = null;
    },
    isStalled: () => stalled,
  };
}
