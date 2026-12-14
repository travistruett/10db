import { availableParallelism, totalmem } from 'node:os';
import {
  CapacityField,
  CapacitySettingsDto,
  type CapacitySettingsInput,
  DEFAULT_CAPACITY_SETTINGS,
  GATE_SLOTS_MAX,
  suggestedCapacity,
  type MachineFactsDto,
} from '@10db/contracts';
import { getAppSetting, setAppSetting, type DbReader, type Json } from '@10db/db';
import { z } from 'zod';
import type { StateStore } from '../events';

const KEY = 'capacity';

/** Only the gate limit, with no default, so a setting saved before it existed reads as never saved. */
const SavedGateSlots = z.object({ gateSlots: z.number().int().min(1).max(GATE_SLOTS_MAX) });

const ALL_FIELDS: readonly CapacityField[] = Object.values(CapacityField);

/**
 * Settings › This Mac › Capacity from its stored value, one field at a time, so a corrupt field
 * takes its default without resetting the others, and is named in `unreadable`. A save writes the
 * lane cap and the disk floor together, so either missing is unreadable; a missing gate limit or memory
 * floor is a save older than it. Nothing stored reads as the defaults.
 */
export function readCapacitySetting(stored: Json | undefined): CapacitySettingsDto {
  if (stored === undefined) return DEFAULT_CAPACITY_SETTINGS;
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return { ...DEFAULT_CAPACITY_SETTINGS, unreadable: [...ALL_FIELDS] };
  }
  const shape = CapacitySettingsDto.shape;
  const unreadable: CapacityField[] = [];
  const lane = shape.machineLaneCap.safeParse(stored[CapacityField.MachineLaneCap]);
  if (!lane.success) unreadable.push(CapacityField.MachineLaneCap);
  const floor = shape.diskFloorGb.safeParse(stored[CapacityField.DiskFloorGb]);
  if (!floor.success) unreadable.push(CapacityField.DiskFloorGb);
  const memory = shape.memoryFloorGb.safeParse(stored[CapacityField.MemoryFloorGb]);
  if (!memory.success) unreadable.push(CapacityField.MemoryFloorGb);
  // A missing limit is this daemon's default; the shape's own is what an older host's answer reads as.
  const storedGates = stored[CapacityField.GateSlots];
  const gates = shape.gateSlots.safeParse(
    storedGates === undefined ? DEFAULT_CAPACITY_SETTINGS.gateSlots : storedGates,
  );
  if (!gates.success) unreadable.push(CapacityField.GateSlots);
  return {
    machineLaneCap: lane.success ? lane.data : DEFAULT_CAPACITY_SETTINGS.machineLaneCap,
    diskFloorGb: floor.success ? floor.data : DEFAULT_CAPACITY_SETTINGS.diskFloorGb,
    memoryFloorGb: memory.success ? memory.data : DEFAULT_CAPACITY_SETTINGS.memoryFloorGb,
    gateSlots: gates.success ? gates.data : DEFAULT_CAPACITY_SETTINGS.gateSlots,
    unreadable,
  };
}

export function capacitySettings(db: DbReader): CapacitySettingsDto {
  return readCapacitySetting(getAppSetting(db, KEY));
}

/**
 * The gate limit the builder saved, or undefined when none was: then `TENDB_GATE_SLOTS`, else the
 * default, sets it. `readCapacitySetting`'s default can't tell saved from never saved.
 */
export function savedGateSlots(db: DbReader): number | undefined {
  const parsed = SavedGateSlots.safeParse(getAppSetting(db, KEY));
  return parsed.success ? parsed.data.gateSlots : undefined;
}

/**
 * Saves the setting. A body without `gateSlots` (from an app older than it) keeps the saved limit,
 * or still none, so `TENDB_GATE_SLOTS` goes on setting it; a body without `memoryFloorGb` keeps the
 * saved floor, or the default.
 */
export function setCapacitySettings(
  state: StateStore,
  input: CapacitySettingsInput,
): CapacitySettingsDto {
  const gateSlots = input.gateSlots ?? savedGateSlots(state.db);
  const memoryFloorGb = input.memoryFloorGb ?? capacitySettings(state.db).memoryFloorGb;
  state.write((ctx) => {
    setAppSetting(ctx, KEY, {
      machineLaneCap: input.machineLaneCap,
      diskFloorGb: input.diskFloorGb,
      memoryFloorGb,
      ...(gateSlots === undefined ? {} : { gateSlots }),
    });
  });
  return capacitySettings(state.db);
}

/** This Mac's cores and memory, and the limits Capacity suggests for them. */
export function machineFacts(): MachineFactsDto {
  const cores = availableParallelism();
  const memoryBytes = totalmem();
  return { cores, memoryBytes, suggested: suggestedCapacity(cores, memoryBytes) };
}
