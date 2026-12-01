import { open } from '@tauri-apps/plugin-dialog';
import { remoteHost } from '../hosts/remote-host';
import { isTauri } from './tauri';

/**
 * True when the native folder panel can pick a folder the daemon can read: inside the desktop app, not in a
 * browser, and only on This Mac, since a remote window's panel would pick a path on this laptop.
 */
export function canChooseFolder(): boolean {
  return isTauri() && remoteHost() === null;
}

/** Opens the native folder panel; the picked path, or null when the builder cancels. */
export function chooseFolder(title = 'Choose a git checkout'): Promise<string | null> {
  return open({ directory: true, title });
}

/** Opens the native file panel; the picked file's path, or null when the builder cancels. */
export function chooseFile(title: string): Promise<string | null> {
  return open({ directory: false, multiple: false, title });
}
