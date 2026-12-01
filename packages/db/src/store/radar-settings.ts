import { DEFAULT_RADAR_SETTINGS, RadarSettingsDto } from '@10db/contracts';
import { getAppSetting, setAppSetting } from './settings';
import type { DbReader, WriteContext } from './store';

/** The app setting that holds Settings › Radar. */
export const RADAR_SETTINGS_KEY = 'radar';

/** Settings › Radar as stored; a missing or unreadable value is the defaults. */
export function getRadarSettings(db: DbReader): RadarSettingsDto {
  const parsed = RadarSettingsDto.safeParse(getAppSetting(db, RADAR_SETTINGS_KEY));
  return parsed.success ? parsed.data : DEFAULT_RADAR_SETTINGS;
}

export function setRadarSettings(ctx: WriteContext, settings: RadarSettingsDto): void {
  setAppSetting(ctx, RADAR_SETTINGS_KEY, settings);
}
