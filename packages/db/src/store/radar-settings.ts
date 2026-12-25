import { DEFAULT_RADAR_SETTINGS, RadarSettingsDto } from '@10db/contracts';
import { readAppSetting, setAppSetting } from './settings';
import type { DbReader, WriteContext } from './store';

/** The app setting that holds Settings › Radar. */
export const RADAR_SETTINGS_KEY = 'radar';

/** Settings › Radar as stored; a missing or unreadable value is the defaults. */
export function getRadarSettings(db: DbReader): RadarSettingsDto {
  return readAppSetting(db, RADAR_SETTINGS_KEY, RadarSettingsDto, DEFAULT_RADAR_SETTINGS);
}

export function setRadarSettings(ctx: WriteContext, settings: RadarSettingsDto): void {
  setAppSetting(ctx, RADAR_SETTINGS_KEY, settings);
}
