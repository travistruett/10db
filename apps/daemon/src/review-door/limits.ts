import type { DoorLink, DoorTable } from './table';

/** Open answers a link may hold at once; past it a request gets 429. */
export const LINK_CONNECTIONS = 64;

const keyOf = (link: DoorLink): string => `${link.label}:${String(link.epoch)}`;

/**
 * What each link of the table may still use: its open answers and its byte quota. The quota is
 * counted down in memory from the table's `quotaBytesLeft`, and starts again from the table only
 * when a new table names a different amount.
 */
export class LinkLimits {
  readonly #open = new Map<string, number>();
  readonly #quota = new Map<string, { granted: number; left: number }>();

  setTable(table: DoorTable): void {
    const kept = new Set<string>();
    for (const link of table.links) {
      const key = keyOf(link);
      kept.add(key);
      if (this.#quota.get(key)?.granted !== link.quotaBytesLeft)
        this.#quota.set(key, { granted: link.quotaBytesLeft, left: link.quotaBytesLeft });
    }
    for (const key of this.#quota.keys()) if (!kept.has(key)) this.#quota.delete(key);
  }

  /** The answer bytes the link may still send. */
  bytesLeft(link: DoorLink): number {
    return this.#quota.get(keyOf(link))?.left ?? 0;
  }

  /** Counts `bytes` against the link; false, and nothing left, when they don't fit. */
  spend(link: DoorLink, bytes: number): boolean {
    const quota = this.#quota.get(keyOf(link));
    if (quota === undefined || quota.left < bytes) {
      if (quota !== undefined) quota.left = 0;
      return false;
    }
    quota.left -= bytes;
    return true;
  }

  /** Takes one of the link's open answers; null when it holds them all. The release runs once. */
  open(link: DoorLink): (() => void) | null {
    const key = keyOf(link);
    const count = this.#open.get(key) ?? 0;
    if (count >= LINK_CONNECTIONS) return null;
    this.#open.set(key, count + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (this.#open.get(key) ?? 1) - 1;
      if (left === 0) this.#open.delete(key);
      else this.#open.set(key, left);
    };
  }
}
