import type { ReviewLabel } from '@10db/contracts';
import type { DoorLink, DoorTable } from './table';

/** Open answers a link may hold at once; past it a request gets 429. A development page asks for hundreds of files. */
export const LINK_CONNECTIONS = 256;

/** A label's answer bytes since its `quotaFrom`, as the `used` line reports them. */
export interface LabelUse {
  label: ReviewLabel;
  quotaFrom: string;
  bytes: number;
}

interface Count {
  quotaFrom: string;
  /** The table's `quotaBytesLeft`: what may be sent from `quotaFrom` on. */
  granted: number;
  bytes: number;
}

/**
 * What each link of the table may still use: its open answers and its byte quota. The quota is
 * counted by label from the table's `quotaFrom`, and starts from zero only when a table names
 * another instant for it (`…00Z` and `…00.000Z` are one), or the label left the table and came
 * back: a new epoch or amount keeps the count. `setTable` returns each count it ended, which the
 * reader adds to the next. `onCount` hears each change.
 */
export class LinkLimits {
  readonly #open = new Map<string, number>();
  readonly #counts = new Map<ReviewLabel, Count>();
  readonly #changed = new Set<ReviewLabel>();
  readonly #onCount: () => void;

  constructor(onCount: () => void) {
    this.#onCount = onCount;
  }

  /** Takes the table's quotas; returns the counts it ended, of labels gone or counted afresh. */
  setTable(table: DoorTable): LabelUse[] {
    const ended: LabelUse[] = [];
    const kept = new Set<ReviewLabel>();
    for (const link of table.links) {
      kept.add(link.label);
      const count = this.#counts.get(link.label);
      if (count !== undefined && sameInstant(count.quotaFrom, link.quotaFrom))
        count.granted = link.quotaBytesLeft;
      else {
        if (count !== undefined) ended.push(useOf(link.label, count));
        this.#counts.set(link.label, {
          quotaFrom: link.quotaFrom,
          granted: link.quotaBytesLeft,
          bytes: 0,
        });
      }
    }
    for (const [label, count] of this.#counts) {
      if (kept.has(label)) continue;
      ended.push(useOf(label, count));
      this.#counts.delete(label);
      this.#changed.delete(label);
    }
    return ended;
  }

  /** The answer bytes the link may still send. */
  bytesLeft(link: DoorLink): number {
    const count = this.#counts.get(link.label);
    return count === undefined ? 0 : Math.max(0, count.granted - count.bytes);
  }

  /** Counts `bytes` against the link; false, and nothing left, when they don't fit. */
  spend(link: DoorLink, bytes: number): boolean {
    const count = this.#counts.get(link.label);
    if (count === undefined) return false;
    const fits = count.granted - count.bytes >= bytes;
    // What doesn't fit uses up the rest, so no later answer of the link starts.
    const next = fits ? count.bytes + bytes : Math.max(count.bytes, count.granted);
    if (next !== count.bytes) {
      count.bytes = next;
      this.#changed.add(link.label);
      this.#onCount();
    }
    return fits;
  }

  /** The counts that changed since the last call, or every label's when `all`. */
  takeUse(all: boolean): LabelUse[] {
    const labels = all ? [...this.#counts.keys()] : [...this.#changed];
    this.#changed.clear();
    return labels.flatMap((label) => {
      const count = this.#counts.get(label);
      return count === undefined ? [] : [useOf(label, count)];
    });
  }

  /** Takes one of the link's open answers; null when it holds them all. The release runs once. */
  open(link: DoorLink): (() => void) | null {
    const key = `${link.label}:${String(link.epoch)}`;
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

const sameInstant = (a: string, b: string): boolean => Date.parse(a) === Date.parse(b);

function useOf(label: ReviewLabel, count: Count): LabelUse {
  return { label, quotaFrom: count.quotaFrom, bytes: count.bytes };
}
