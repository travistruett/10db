import { disable, enable, isEnabled } from '@tauri-apps/plugin-autostart';
import { isTauri } from './tauri';

// Open at Login is the shell's login item for this app (a LaunchAgent started with `--at-login`, which leaves the
// window hidden); the daemon stores nothing.

/** The installed app only: a browser has no login item, and a dev build would register its own binary. */
export function openAtLoginAvailable(): boolean {
  return isTauri() && !import.meta.env.DEV;
}

export function readOpenAtLogin(): Promise<boolean> {
  return isEnabled();
}

export function setOpenAtLogin(on: boolean): Promise<void> {
  return on ? enable() : disable();
}
