import type { HostRef } from '../daemon/connection';
import { useDaemon } from '../daemon/provider';

let current: HostRef | null = null;

/** Called by `resolveConnection` with the Mac this load shows; null for This Mac. */
export function pinRemoteHost(host: HostRef | null): void {
  current = host;
}

/** The Mac this window shows when it is not this one, outside React; set once per load by resolveConnection. */
export function remoteHost(): HostRef | null {
  return current;
}

/** Whether the window outside React shows another Mac: the controls that only work on the Mac running 10db read it. */
export function hostIsRemote(): boolean {
  return current !== null;
}

/** The Mac this window shows when it is not this one. */
export function useRemoteHost(): HostRef | null {
  return useDaemon().connection.host ?? null;
}

/**
 * Whether the window shows another Mac. A control that opens a folder panel, a terminal, a page on a loopback
 * address or a browser here reaches this Mac, not the one whose daemon it drives, so it says so and offers the
 * host's own way when this is true.
 */
export function useHostIsRemote(): boolean {
  return useRemoteHost() !== null;
}
