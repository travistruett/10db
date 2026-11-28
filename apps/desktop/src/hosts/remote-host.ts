import type { HostRef } from '../daemon/connection';
import { useDaemon } from '../daemon/provider';

let current: HostRef | null = null;

/** Called by `resolveConnection` with the Mac this load shows; null for This Mac. */
export function pinRemoteHost(host: HostRef | null): void {
  current = host;
}

/**
 * The Mac this window shows when it is not this one, outside React; set once per load by resolveConnection.
 * @public
 */
export function remoteHost(): HostRef | null {
  return current;
}

/**
 * The Mac this window shows when it is not this one.
 * @public
 */
export function useRemoteHost(): HostRef | null {
  return useDaemon().connection.host ?? null;
}
