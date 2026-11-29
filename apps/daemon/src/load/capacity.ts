import { availableParallelism, totalmem } from 'node:os';
import {
  CapacitySettingsDto,
  type CapacitySettingsInput,
  DEFAULT_CAPACITY_SETTINGS,
  GATE_SLOTS_MAX,
  suggestedCapacity,
  type MachineFactsDto,
} from '@10db/contracts';
import { getAppSetting, setAppSetting, type DbReader } from '@10db/db';
import { z } from 'zod';
import type { StateStore } from '../events';

// Settings › This Mac › Capacity, kept as one app setting. A missing or unreadable value reads as the
// defaults: four lanes across all projects, a 20 GB free-disk floor and one gate at a time.

const KEY = 'capacity';

/** Only the gate limit, with no default, so a setting saved before it existed reads as never saved. */
const SavedGateSlots = z.object({ gateSlots: z.number().int().min(1).max(GATE_SLOTS_MAX) });

export function capacitySettings(db: DbReader): CapacitySettingsDto {
  const parsed = CapacitySettingsDto.safeParse(getAppSetting(db, KEY));
  return parsed.success ? parsed.data : DEFAULT_CAPACITY_SETTINGS;
}

/**
 * The gate limit the builder saved, or undefined when none was: then `TENDB_GATE_SLOTS`, else 1,
 * sets it. The stored default of 1 can't tell the two apart.
 */
export function savedGateSlots(db: DbReader): number | undefined {
  const parsed = SavedGateSlots.safeParse(getAppSetting(db, KEY));
  return parsed.success ? parsed.data.gateSlots : undefined;
}

/**
 * Saves the setting. A body without `gateSlots` (from an app older than it) keeps the saved limit,
 * or still none, so `TENDB_GATE_SLOTS` goes on setting it.
 */
export function setCapacitySettings(
  state: StateStore,
  input: CapacitySettingsInput,
): CapacitySettingsDto {
  const gateSlots = input.gateSlots ?? savedGateSlots(state.db);
  state.write((ctx) => {
    setAppSetting(ctx, KEY, {
      machineLaneCap: input.machineLaneCap,
      diskFloorGb: input.diskFloorGb,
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
