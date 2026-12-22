import { ledgerFileMemberKeys, type ProcessTable } from '../sandbox';
import type { AppLease } from './app-runtime';

// A port outlives the app that had it: once an app stops, any program may take its address. A share's door sends
// strangers to that address, so what listens there is proved to be the app before it is opened and while it is.

export interface PortHeldReaders {
  /** Every process listening on the port; rejects when that can't be read. */
  listeners(port: number): Promise<readonly { readonly pid: number }[]>;
  readonly table: ProcessTable;
}

/**
 * Whether all that listens at the lease's address is the app the runtime started: the one container it captured,
 * or processes that descend from the start command's. An answer that can't be read, no listener at all, and one
 * listener that is anything else are each a no.
 */
export async function holdsPort(
  lease: Pick<AppLease, 'appUrl' | 'ledgerPath' | 'holdsPublisher' | 'publisherRefused'>,
  readers: PortHeldReaders,
): Promise<boolean> {
  if (lease.publisherRefused === true) return false;
  if (lease.holdsPublisher !== undefined) return lease.holdsPublisher();
  if (lease.ledgerPath === null) return false;
  const port = Number(new URL(lease.appUrl).port);
  if (!Number.isInteger(port) || port < 1) return false;
  try {
    const listeners = await readers.listeners(port);
    const members = ledgerFileMemberKeys(lease.ledgerPath);
    if (listeners.length === 0 || members.size === 0) return false;
    const rows = new Map((await readers.table()).map((row) => [row.pid, row]));
    const descends = (pid: number): boolean => {
      const seen = new Set<number>();
      for (let at = rows.get(pid); at !== undefined && !seen.has(at.pid); at = rows.get(at.ppid)) {
        if (members.has(`${String(at.pid)}:${at.startedAt}`)) return true;
        seen.add(at.pid);
      }
      return false;
    };
    return listeners.every(({ pid }) => descends(pid));
  } catch {
    return false;
  }
}
