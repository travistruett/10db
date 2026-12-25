import {
  AdmissionHoldKind,
  WorkstreamState,
  type AdmissionDto,
  type AdmissionHoldDto,
} from '@10db/contracts';
import { countLanes, countWorkstreams, type DbReader } from '@10db/db';
import {
  CLEAR_MARGIN_BYTES,
  gigabytes,
  memoryClearBytes,
  memoryShortage,
  type DiskHold,
  type LoadGuard,
  type MemoryHold,
  type MemoryReading,
  type OverloadEpisode,
  diskFree,
} from '../load';

/** What the admission gate weighs, read once. */
export interface AdmissionFacts {
  /** The overload on now, or null. */
  readonly overload: OverloadEpisode | null;
  /** Free disk while it holds lanes, or null when it doesn't. */
  readonly disk: {
    readonly freeBytes: number;
    readonly floorBytes: number;
    readonly clearBytes: number;
  } | null;
  /** The memory reading while it holds lanes, or null when it doesn't. */
  readonly memory: MemoryReading | null;
  /** Lanes running across all projects, the machine's cap, and the lanes queued behind it. */
  readonly lanes: { readonly running: number; readonly cap: number; readonly queued: number };
}

function clockTime(at: Date): string {
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
}

/** What holds new work now, one line each, in the order load, disk, memory, lane cap. */
export function admissionHolds(facts: AdmissionFacts): AdmissionHoldDto[] {
  const holds: AdmissionHoldDto[] = [];
  const { overload, disk, memory, lanes } = facts;
  if (overload !== null) {
    const limit = overload.factor * overload.cores;
    const bar = `${String(limit)} (${String(overload.factor)}× the ${String(overload.cores)} cores)`;
    holds.push({
      kind: AdmissionHoldKind.Load,
      // The hold ends lower than it starts, so the load can be under the limit while it lasts.
      line:
        overload.load > limit
          ? `New lanes and gates wait: the load has stayed above ${bar} since ${clockTime(overload.since)}.`
          : `New lanes and gates wait: the load went above ${bar} at ${clockTime(overload.since)} and has not settled yet.`,
    });
  }
  if (disk !== null)
    holds.push({
      kind: AdmissionHoldKind.Disk,
      line: `New lanes wait: ${diskFree(disk)}. They start again above ${gigabytes(disk.clearBytes)} GB.`,
    });
  if (memory !== null)
    holds.push({
      kind: AdmissionHoldKind.Memory,
      line: `New lanes wait: memory is short (${memoryShortage(memory, memoryClearBytes(memory))}). They start again when it eases.`,
    });
  if (lanes.running >= lanes.cap && lanes.queued > 0)
    holds.push({
      kind: AdmissionHoldKind.LaneCap,
      line: `${String(lanes.running)} of ${String(lanes.cap)} lanes are running across all projects; queued work waits for one to finish.`,
    });
  return holds;
}

export interface Admission {
  /** Whether the scheduler launches nothing this tick: an overload, low disk or an update's drain. */
  held(): boolean;
  /** Whether the Mac's load is the only hold on: no low disk, memory pressure or update drain besides. */
  heldOnlyForLoad(): boolean;
  /** What holds new work now and the readings behind it, for Factory. */
  status(): AdmissionDto;
}

export interface AdmissionOptions {
  readonly load: Pick<LoadGuard, 'holding' | 'episode'>;
  readonly disk: DiskHold;
  readonly memory: MemoryHold;
  readonly drain: { readonly draining: boolean };
  /**
   * Whether an update holds new work, reported to readers: its drain, or its install, which stops the
   * scheduler without one and so is no part of `held`.
   */
  updateHold(): boolean;
  /** The lane cap across all projects, read each time. */
  laneCap(): number;
  readonly db: DbReader;
}

/**
 * The one gate in front of new lanes. The lane cap is not part of `held`: the scheduler counts it per
 * lane, since a warm session may close to make room. It is reported here so Factory can say why
 * queued work waits.
 */
export function createAdmission(opts: AdmissionOptions): Admission {
  return {
    held: () =>
      opts.load.holding() || opts.disk.holding() || opts.memory.holding() || opts.drain.draining,
    heldOnlyForLoad: () =>
      opts.load.holding() && !opts.disk.holding() && !opts.memory.holding() && !opts.drain.draining,
    status() {
      const holdingDisk = opts.disk.holding();
      const reading = opts.disk.reading();
      const holdingMemory = opts.memory.holding();
      const memory = opts.memory.reading();
      const cap = opts.laneCap();
      const running = countLanes(opts.db).global;
      const queued = countWorkstreams(opts.db, [WorkstreamState.Queued]);
      return {
        holds: admissionHolds({
          overload: opts.load.episode(),
          disk:
            holdingDisk && reading.freeBytes !== null
              ? {
                  freeBytes: reading.freeBytes,
                  floorBytes: reading.floorBytes,
                  clearBytes: reading.floorBytes + CLEAR_MARGIN_BYTES,
                }
              : null,
          memory: holdingMemory ? memory : null,
          lanes: { running, cap, queued },
        }),
        freeBytes: reading.freeBytes,
        diskFloorBytes: reading.floorBytes,
        memory: {
          pressure: memory.pressure,
          engineFreeBytes: memory.engineFreeBytes,
          floorBytes: memory.floorBytes,
        },
        lanesRunning: running,
        machineLaneCap: cap,
        updateHold: opts.updateHold(),
      };
    },
  };
}
