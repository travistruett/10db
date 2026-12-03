import type { InboxItemId } from '@10db/contracts';
import { BuilderOwns, CARD_OPENS, Urgency } from '@10db/contracts';
import { findOpenByFoldKey, listProjects, type DbReader } from '@10db/db';
import type { Clock, Timer } from '../clock';
import { CardTier, decidedByBuilder, type InboxService } from '../inbox';
import type { Logger } from '../log';
import { memoryCard, MEMORY_FOLD_KEY } from './card';
import { projectForMachineCard } from './card-project';

/** Where the memory floor is set: Settings › Capacity. */
const CAPACITY_SETTINGS = { to: 'settings', section: 'capacity', label: 'Open Capacity' } as const;

/** How far above the floor the engine's free memory must climb before a hold ends. */
export const MEMORY_CLEAR_MARGIN_BYTES = 1_000_000_000;
/** How often memory is sampled. */
export const SAMPLE_EVERY_MS = 30_000;
/** How long a hold with nothing of 10db's running lasts before it raises its card. */
export const CARD_AFTER_MS = 10 * 60_000;

/** macOS memory pressure levels. */
const PRESSURE_WARNING = 2;
const PRESSURE_CRITICAL = 4;

export interface MemoryReading {
  /** macOS memory pressure: 1 normal, 2 warning, 4 critical; null when it cannot be read. */
  readonly pressure: number | null;
  /** The container engine's memory limit less its containers' use; null with no engine or no read. */
  readonly engineFreeBytes: number | null;
  /** The engine's whole memory limit, from the same read as `engineFreeBytes`. */
  readonly engineTotalBytes: number | null;
  readonly floorBytes: number;
}

/** What one read of the container engine gives. */
export interface EngineMemory {
  readonly freeBytes: number;
  readonly totalBytes: number;
}

export interface MemoryHold {
  /** Whether new lanes and cuts wait for memory. */
  holding(): boolean;
  /** The last readings and the floor, as Factory and Settings show them. */
  reading(): MemoryReading;
  start(): void;
  stop(): void;
}

export interface MemoryHoldOptions {
  /** Whether a lane or gate of 10db's is running. */
  busy(): boolean;
  floorBytes(): number;
  /** macOS memory pressure, or null when it cannot be read. */
  pressure(): Promise<number | null>;
  /** The container engine's free memory; null with no engine, no project using Docker, or no read. */
  engine(): Promise<EngineMemory | null>;
  readonly clock: Clock;
  readonly db: DbReader;
  readonly inbox: Pick<InboxService, 'flag' | 'withdraw'>;
  readonly logger: Logger;
}

/**
 * The engine's free memory at which a hold ends: the floor plus the margin, but never above the
 * engine's whole memory, which a hold could not bring it past.
 */
export function memoryClearBytes(reading: MemoryReading): number {
  const clear = reading.floorBytes + MEMORY_CLEAR_MARGIN_BYTES;
  return reading.engineTotalBytes === null ? clear : Math.min(clear, reading.engineTotalBytes);
}

/**
 * Whether new lanes wait, from one reading. Holds on critical pressure, on a warning while 10db has
 * something running (with nothing running a warning is the builder's own apps, which holding
 * cannot ease), and when the engine's free memory is under a floor above 0. Once held it lets go
 * only when none of those holds and the engine's free memory is a margin above the floor, so it
 * does not flap at the edge (`memoryClearBytes`). An engine whose whole memory is at or under the
 * floor is ignored: holding cannot ease it. A reading that is null never holds.
 */
export function memoryHolds(input: {
  readonly reading: MemoryReading;
  readonly busy: boolean;
  readonly held: boolean;
}): boolean {
  const { pressure, engineFreeBytes, engineTotalBytes, floorBytes } = input.reading;
  const engineOn =
    floorBytes > 0 &&
    engineFreeBytes !== null &&
    engineTotalBytes !== null &&
    engineTotalBytes > floorBytes;
  const pressured = pressure === PRESSURE_CRITICAL || (pressure === PRESSURE_WARNING && input.busy);
  if (pressured) return true;
  if (!engineOn) return false;
  if (engineFreeBytes < floorBytes) return true;
  return input.held && engineFreeBytes < memoryClearBytes(input.reading);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Holds new lanes while memory is short (`memoryHolds`), sampled every 30 seconds on a timer of its
 * own and never while the last sample is in flight. It does not hold gates, ships or teardowns:
 * those free memory. Under a standing warning the hold lifts when the last lane ends, the next tick
 * launches up to the cap, and it holds again: a burst throttle, not a bound. A hold that lasts
 * `CARD_AFTER_MS` with nothing of 10db's running raises one card opening Capacity, withdrawn when
 * the hold clears; a card a run before this one left open is withdrawn when the hold is made.
 */
export function createMemoryHold(opts: MemoryHoldOptions): MemoryHold {
  let latest: {
    pressure: number | null;
    engineFreeBytes: number | null;
    engineTotalBytes: number | null;
  } = { pressure: null, engineFreeBytes: null, engineTotalBytes: null };
  let held = false;
  let idleSince: number | null = null;
  let card: { readonly id: InboxItemId; body: string } | null = null;
  let timer: Timer | null = null;
  let running = false;
  let inFlight = false;

  for (const project of listProjects(opts.db)) {
    try {
      const stale = findOpenByFoldKey(opts.db, project.id, MEMORY_FOLD_KEY);
      if (stale) opts.inbox.withdraw(stale.id);
    } catch (error) {
      opts.logger.error(
        { err: errorText(error) },
        'could not withdraw a memory card left from before a restart',
      );
    }
  }

  function reading(): MemoryReading {
    return { ...latest, floorBytes: opts.floorBytes() };
  }

  function raise(now: MemoryReading): void {
    const content = memoryCard(now, memoryClearBytes(now));
    if (card?.body === content.body) return;
    const projectId = projectForMachineCard(opts.db);
    if (projectId === null) return;
    try {
      const item = opts.inbox.flag({
        projectId,
        workstreamId: null,
        tier: CardTier.Ask,
        urgency: Urgency.High,
        detail: { [CARD_OPENS]: CAPACITY_SETTINGS },
        closesWhen: { by: 'withdrawn', when: 'memory is no longer short (memory)' },
        decision: decidedByBuilder(BuilderOwns.YourHands),
        title: content.title,
        body: content.body,
        brief: {
          happened: 'Memory has been short for ten minutes, so no new task has started.',
          yours:
            'Nothing of 10db’s is running, so the memory is held by your own apps or containers, which only you can close.',
          did: ['Held new tasks and new copies.', 'Left gates, landings and clean-up running.'],
          ifLeft: 'New tasks wait until memory eases, then start by themselves.',
        },
        foldKey: content.foldKey,
        refresh: true,
      });
      card = { id: item.id, body: content.body };
    } catch (error) {
      opts.logger.error({ err: errorText(error) }, 'could not raise the memory card');
    }
  }

  function clear(): void {
    held = false;
    idleSince = null;
    try {
      if (card) opts.inbox.withdraw(card.id);
    } catch (error) {
      opts.logger.error({ err: errorText(error) }, 'could not withdraw the memory card');
    }
    card = null;
  }

  /** Moves the hold to what the last readings say, and keeps the card in step with it. */
  function evaluate(): boolean {
    const now = reading();
    const busy = opts.busy();
    const next = memoryHolds({ reading: now, busy, held });
    if (next && !held) {
      held = true;
      opts.logger.warn({ ...now }, 'memory is short: holding new lanes');
    } else if (!next && held) {
      opts.logger.info({ ...now }, 'memory has eased: new lanes may start');
      clear();
    }
    if (held && !busy) {
      const at = opts.clock.now().getTime();
      idleSince ??= at;
      if (at - idleSince >= CARD_AFTER_MS) raise(now);
    } else {
      idleSince = null;
    }
    return held;
  }

  async function sample(): Promise<void> {
    if (inFlight) return;
    inFlight = true;
    try {
      const [pressure, engine] = await Promise.all([
        opts.pressure().catch(() => null),
        opts.engine().catch(() => null),
      ]);
      // A sample that ends after stop() touches nothing: the inbox and the database may be closed.
      if (!running) return;
      latest = {
        pressure,
        engineFreeBytes: engine?.freeBytes ?? null,
        engineTotalBytes: engine?.totalBytes ?? null,
      };
      evaluate();
    } finally {
      inFlight = false;
    }
  }

  function schedule(): void {
    if (!running) return;
    timer = opts.clock.setTimeout(() => {
      void sample()
        .catch((error: unknown) => {
          opts.logger.error({ err: errorText(error) }, 'could not sample memory');
        })
        .finally(schedule);
    }, SAMPLE_EVERY_MS);
  }

  return {
    holding: evaluate,
    reading,
    start() {
      if (running) return;
      running = true;
      void sample()
        .catch((error: unknown) => {
          opts.logger.error({ err: errorText(error) }, 'could not sample memory');
        })
        .finally(schedule);
    },
    stop() {
      running = false;
      timer?.cancel();
      timer = null;
    },
  };
}
