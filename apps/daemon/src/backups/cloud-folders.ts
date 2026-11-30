import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { OffsiteFolderOption } from '@10db/contracts';

/** Google Drive for desktop names each account's folder `GoogleDrive-<account>` under this one. */
const CLOUD_STORAGE = ['Library', 'CloudStorage'] as const;
const GOOGLE_DRIVE_PREFIX = 'GoogleDrive-';
const MY_DRIVE = 'My Drive';

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** Every Google Drive account's `My Drive` folder on this Mac, by account; none when Drive isn't installed. */
export function findGoogleDriveFolders(builderHome: string): OffsiteFolderOption[] {
  const root = join(builderHome, ...CLOUD_STORAGE);
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return [];
  }
  return names
    .filter((name) => name.startsWith(GOOGLE_DRIVE_PREFIX))
    .map((name) => ({
      path: join(root, name, MY_DRIVE),
      label: name.slice(GOOGLE_DRIVE_PREFIX.length),
    }))
    .filter((option) => option.label !== '' && isDirectory(option.path))
    .sort((a, b) => a.label.localeCompare(b.label));
}
