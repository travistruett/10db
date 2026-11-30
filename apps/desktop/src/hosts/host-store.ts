import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';
import { isTauri } from '../desktop/tauri';

/** One Mac the window may show besides this one, as the shell's `host_state` answers it. */
export const HostEntry = z.object({
  name: z.string().min(1),
  url: z.url(),
  /** A token is in the Keychain and nothing at the url refused it this launch. */
  paired: z.boolean(),
  /** Something at the url answered 401 to the token this launch; the Keychain item is kept. */
  rejected: z.boolean(),
});
export type HostEntry = z.infer<typeof HostEntry>;

/** The shell's hosts, the one the window shows (null: This Mac) and the Keychain's refusal of its token. */
export const HostState = z.object({
  hosts: z.array(HostEntry),
  selected: z.string().nullable(),
  keychainError: z.string().nullable(),
});
export type HostState = z.infer<typeof HostState>;

/** A host command the shell refused; the message is the shell's own, which never holds a token. */
export class HostCommandError extends Error {
  override readonly name = 'HostCommandError';
}

/** Only the app's shell keeps hosts; a browser build has none. */
export function hostsAvailable(): boolean {
  return isTauri();
}

async function hostCommand(cmd: string, args?: Record<string, unknown>): Promise<unknown> {
  try {
    return await invoke(cmd, args);
  } catch (error) {
    throw new HostCommandError(error instanceof Error ? error.message : String(error));
  }
}

let leaving = false;

/** True from the start of selectHost or removeHost until the reload: the 401 watcher stands down. */
export function isLeavingHost(): boolean {
  return leaving;
}

/** Runs a switch with the watcher stood down; a failed one stands it up again. */
async function leaveWith(cmd: string, args: Record<string, unknown>): Promise<void> {
  leaving = true;
  try {
    await hostCommand(cmd, args);
  } catch (error) {
    leaving = false;
    throw error;
  }
}

/**
 * The shell's hosts. A Keychain refusal is kept for the shell's launch, so asking again shows no dialog;
 * `retry` (Pair Again's Retry) forgets it and asks the Keychain again.
 */
export async function readHostState(options: { retry?: boolean } = {}): Promise<HostState> {
  return HostState.parse(await hostCommand('host_state', { retry: options.retry ?? false }));
}

/** Keeps a newly paired host's token in the Keychain and lists it, selects it, then reloads onto it. */
export async function saveHost(input: { name: string; url: string; token: string }): Promise<void> {
  await hostCommand('save_host', input);
  window.location.reload();
}

/** Shows another Mac, or This Mac for null; the shell stops or starts this Mac's daemon, then the window reloads. */
export async function selectHost(url: string | null): Promise<void> {
  await leaveWith('select_host', { url });
  window.location.reload();
}

/**
 * Something at the host's url answered 401 to its token: the host reads unpaired and rejected for the shell's
 * launch, and its Keychain item is kept, since another 10db on the same address answers the same way.
 */
export async function rejectHostToken(url: string): Promise<void> {
  await hostCommand('reject_host_token', { url });
}

/**
 * Deletes the host's entry and token, then reloads onto This Mac when it was the one shown. For the shown host,
 * `revoke` (its `DELETE /devices/me`) runs once the 401 watcher stands down; its failure never stops the removal.
 */
export async function removeHost(
  url: string,
  options: { revoke?: () => Promise<void> } = {},
): Promise<void> {
  const { selected } = await readHostState();
  if (selected !== url) {
    await hostCommand('remove_host', { url });
    return;
  }
  leaving = true;
  await options.revoke?.().catch(() => undefined);
  await leaveWith('remove_host', { url });
  window.location.reload();
}
