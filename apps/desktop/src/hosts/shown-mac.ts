import type { HostRef } from '../daemon/connection';
import type { HostState } from './host-store';

/**
 * The selected host when this Mac holds no usable token for it: the Keychain's refusal if it refused, and whether
 * the host answered this launch's token with a 401.
 */
export interface Unpaired {
  readonly host: HostRef;
  readonly keychainError: string | null;
  readonly rejected: boolean;
}

/** What the window shows: This Mac, a paired host, a host it must pair again with, or why it can't tell. */
export type Shown =
  | { readonly kind: 'this-mac' }
  | { readonly kind: 'host'; readonly host: HostRef }
  | ({ readonly kind: 'unpaired' } & Unpaired)
  | { readonly kind: 'unreadable'; readonly message: string };

export function shownMac(state: HostState): Shown {
  const url = state.selected;
  if (url === null) return { kind: 'this-mac' };
  const entry = state.hosts.find((host) => host.url === url);
  const host = { name: entry?.name ?? url, url };
  if (entry?.paired === true) return { kind: 'host', host };
  return {
    kind: 'unpaired',
    host,
    keychainError: state.keychainError,
    rejected: entry?.rejected === true,
  };
}

/**
 * The Mac to show at load, from the shell's `host_state`. A read that fails says so with the shell's message,
 * which names the file: showing This Mac would hide a selected host and start this Mac's work in its place.
 */
export async function shownAtLoad(read: () => Promise<HostState>): Promise<Shown> {
  return read().then(shownMac, (error: unknown) => ({
    kind: 'unreadable' as const,
    message: error instanceof Error ? error.message : String(error),
  }));
}
