import { statfsSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DbReader } from '@10db/db';
import type { InboxService } from '../inbox';
import type { Logger } from '../log';
import { createCapacityCard } from './capacity-card';
import { diskCard, DISK_FOLD_KEY } from './card';

/** How far above the floor free disk must climb before a hold ends, so it doesn't flap at the edge. */
export const CLEAR_MARGIN_BYTES = 5_000_000_000;

export interface DiskReading {
  /** Null when the volume could not be read. */
  readonly freeBytes: number | null;
  readonly floorBytes: number;
}

export interface DiskHold {
  /** Reads free disk and says whether new lanes wait for it. */
  holding(): boolean;
  /** Free disk now and the floor, as Factory and Settings show them. */
  reading(): DiskReading;
}

export interface DiskHoldOptions {
  /** Free bytes on the volume worktrees are made on; null when it cannot be read. */
  freeBytes(): number | null;
  floorBytes(): number;
  readonly db: DbReader;
  readonly inbox: Pick<InboxService, 'flag' | 'withdraw'>;
  readonly logger: Logger;
}

/**
 * The free bytes a process may use on the volume holding `path`, read at its nearest existing
 * ancestor since the worktree root is made only when the first worktree is cut; null when none reads.
 */
export function systemFreeBytes(path: string): () => number | null {
  return () => {
    for (let at = path; ; at = dirname(at)) {
      try {
        const stats = statfsSync(at);
        return stats.bavail * stats.bsize;
      } catch {
        if (dirname(at) === at) return null;
      }
    }
  };
}

/**
 * Holds new lanes while free disk is below the floor, and lets them go once it is back above the
 * floor plus `CLEAR_MARGIN_BYTES`. A disk it cannot read never holds. One card says so while it
 * holds; a card a run before this one left open is withdrawn when the hold is made.
 */
export function createDiskHold(opts: DiskHoldOptions): DiskHold {
  let held = false;

  const card = createCapacityCard({
    name: 'disk',
    foldKey: DISK_FOLD_KEY,
    when: 'free disk is above the floor again (disk)',
    brief: {
      happened: 'Free disk has fallen below the floor, so no new task has started.',
      yours:
        'Only you can free the space: delete files or empty the Trash, or lower the floor in Capacity settings.',
      did: ['Held new tasks.', 'Left checks and ships running.'],
      ifLeft: 'New tasks wait until more space is free, then start by themselves.',
    },
    db: opts.db,
    inbox: opts.inbox,
    logger: opts.logger,
  });

  function clear(): void {
    held = false;
    card.clear();
  }

  return {
    holding() {
      const freeBytes = opts.freeBytes();
      const floorBytes = opts.floorBytes();
      if (freeBytes === null) {
        if (held) clear();
        return false;
      }
      if (!held && freeBytes < floorBytes) {
        held = true;
        opts.logger.warn({ freeBytes, floorBytes }, 'free disk is low: holding new lanes');
      } else if (held && freeBytes >= floorBytes + CLEAR_MARGIN_BYTES) {
        opts.logger.info({ freeBytes, floorBytes }, 'free disk is back: new lanes may start');
        clear();
      }
      if (held) {
        const clearBytes = floorBytes + CLEAR_MARGIN_BYTES;
        card.raise(diskCard({ freeBytes, floorBytes, clearBytes }));
      }
      return held;
    },
    reading: () => ({ freeBytes: opts.freeBytes(), floorBytes: opts.floorBytes() }),
  };
}
