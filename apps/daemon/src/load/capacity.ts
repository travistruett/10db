import { CapacitySettingsDto, DEFAULT_CAPACITY_SETTINGS } from '@10db/contracts';
import { getAppSetting, setAppSetting, type DbReader } from '@10db/db';
import type { StateStore } from '../events';

// Settings › This Mac › Capacity, kept as one app setting. A missing or unreadable value reads as the
// defaults: four lanes across all projects, and a 20 GB free-disk floor.

const KEY = 'capacity';

export function capacitySettings(db: DbReader): CapacitySettingsDto {
  const parsed = CapacitySettingsDto.safeParse(getAppSetting(db, KEY));
  return parsed.success ? parsed.data : DEFAULT_CAPACITY_SETTINGS;
}

export function setCapacitySettings(
  state: StateStore,
  input: CapacitySettingsDto,
): CapacitySettingsDto {
  state.write((ctx) => {
    setAppSetting(ctx, KEY, { ...input });
  });
  return capacitySettings(state.db);
}
