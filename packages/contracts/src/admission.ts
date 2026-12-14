import { z } from 'zod';

/** What holds new work back on this Mac. */
export const AdmissionHoldKind = {
  /** The load has stayed above the cores by a quarter: new lanes and gates wait. */
  Load: 'load',
  /** Free disk is below the floor: new lanes wait. */
  Disk: 'disk',
  /** Lanes across all projects have reached the machine's cap: queued work waits. */
  LaneCap: 'lane_cap',
  /** macOS memory pressure, or the container engine's free memory, is short: new lanes wait. */
  Memory: 'memory',
} as const;
export type AdmissionHoldKind = (typeof AdmissionHoldKind)[keyof typeof AdmissionHoldKind];

export const AdmissionHoldDto = z.object({
  kind: z.enum([
    AdmissionHoldKind.Load,
    AdmissionHoldKind.Disk,
    AdmissionHoldKind.LaneCap,
    AdmissionHoldKind.Memory,
  ]),
  /** One sentence for Factory, saying what waits and why. */
  line: z.string().min(1),
});
export type AdmissionHoldDto = z.infer<typeof AdmissionHoldDto>;

/** What the admission gate holds now, and the readings behind it. */
export const AdmissionDto = z.object({
  /** In the order load, disk, memory, lane cap; empty when nothing holds. */
  holds: z.array(AdmissionHoldDto),
  /** Free bytes on the volume worktrees are made on; null when the disk is not watched or unreadable. */
  freeBytes: z.number().nonnegative().nullable(),
  diskFloorBytes: z.number().nonnegative(),
  /** What the memory hold last read: macOS pressure (1, 2 or 4), the engine's free bytes, and the floor. */
  memory: z.object({
    pressure: z.number().int().nullable(),
    engineFreeBytes: z.number().nonnegative().nullable(),
    floorBytes: z.number().nonnegative(),
  }),
  lanesRunning: z.number().int().nonnegative(),
  machineLaneCap: z.number().int().positive(),
  /**
   * An update of the app holds new work: it drains, or it is installing. False while one only waits
   * for a quiet moment; absent from a host too old to say.
   */
  updateHold: z.boolean().optional(),
});
export type AdmissionDto = z.infer<typeof AdmissionDto>;

/** The most gates Settings › Capacity, or `TENDB_GATE_SLOTS`, lets run at once. */
export const GATE_SLOTS_MAX = 64;

/** A saved Capacity limit, as `CapacitySettingsDto.unreadable` names it. */
export const CapacityField = {
  MachineLaneCap: 'machineLaneCap',
  DiskFloorGb: 'diskFloorGb',
  MemoryFloorGb: 'memoryFloorGb',
  GateSlots: 'gateSlots',
} as const;
export type CapacityField = (typeof CapacityField)[keyof typeof CapacityField];

/**
 * Settings › This Mac › Capacity: the lane cap across all projects, the free-disk floor and the gates
 * at once. `GET /settings/capacity` answers the values in effect, so `gateSlots` is the limit the
 * slots hold now, which `TENDB_GATE_SLOTS` sets until a value is saved here. `unreadable` names each
 * saved limit that couldn't be read and reads as its default; a save clears it.
 */
export const CapacitySettingsDto = z.object({
  machineLaneCap: z.number().int().min(1).max(32),
  diskFloorGb: z.number().int().min(1).max(10_000),
  /** The container engine's free memory under which new lanes wait; 0 turns that off. */
  memoryFloorGb: z.number().int().min(0).max(1000).default(2),
  gateSlots: z.number().int().min(1).max(GATE_SLOTS_MAX).default(1),
  unreadable: z.array(z.enum(CapacityField)).default([]),
});
export type CapacitySettingsDto = z.infer<typeof CapacitySettingsDto>;

/**
 * `PUT /settings/capacity`'s body. An app older than Gates at Once sends no `gateSlots`, and the
 * limit in effect stays, rather than reading as the answer's fallback of 1 and cutting the host's
 * gates; an app older than the memory floor sends no `memoryFloorGb`, and the saved floor stays.
 */
export const CapacitySettingsInput = CapacitySettingsDto.omit({ unreadable: true }).extend({
  gateSlots: z.number().int().min(1).max(GATE_SLOTS_MAX).optional(),
  memoryFloorGb: z.number().int().min(0).max(1000).optional(),
});
export type CapacitySettingsInput = z.infer<typeof CapacitySettingsInput>;

/** What the Capacity settings read as until the builder changes them: four lanes, a 20 GB disk floor, a 2 GB memory floor, two gates. */
export const DEFAULT_CAPACITY_SETTINGS: CapacitySettingsDto = {
  machineLaneCap: 4,
  diskFloorGb: 20,
  memoryFloorGb: 2,
  gateSlots: 2,
  unreadable: [],
};

/** This Mac's cores and memory, and the limits suggested for them (`GET /settings/capacity/machine`). */
export const MachineFactsDto = z.object({
  cores: z.int().positive(),
  memoryBytes: z.number().positive(),
  suggested: z.object({ machineLaneCap: z.int(), gateSlots: z.int() }),
});
export type MachineFactsDto = z.infer<typeof MachineFactsDto>;

const GB = 1024 ** 3;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * The limits Capacity suggests for a Mac: a lane for every two cores and every 4 GB, between 4 and 32;
 * a gate for every eight cores and every 8 GB, between 1 and 8. Whichever of cores and memory runs out
 * first sets each.
 */
export function suggestedCapacity(
  cores: number,
  memoryBytes: number,
): { machineLaneCap: number; gateSlots: number } {
  const gb = memoryBytes / GB;
  return {
    machineLaneCap: clamp(Math.min(Math.floor(cores / 2), Math.floor(gb / 4)), 4, 32),
    gateSlots: clamp(Math.min(Math.floor(cores / 8), Math.floor(gb / 8)), 1, 8),
  };
}
