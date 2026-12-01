import { ResearchRunId } from '@10db/contracts';
import { useSyncExternalStore } from 'react';
import { z } from 'zod';

// The reports the builder has opened, kept per window in `localStorage`: "New" marks the ones not in it.
// The read and the write are the only effects, each in try/catch.

export const SEEN_REPORTS_KEY = 'tendb.radar.seen';

const Stored = z.array(ResearchRunId);

/** Remembered ids stop growing here; the oldest fall off. */
const KEEP = 500;

let seen: ReadonlySet<ResearchRunId> | null = null;
const listeners = new Set<() => void>();

function read(): ReadonlySet<ResearchRunId> {
  if (seen !== null) return seen;
  try {
    const raw = localStorage.getItem(SEEN_REPORTS_KEY);
    const parsed = raw === null ? null : Stored.safeParse(JSON.parse(raw));
    seen = new Set(parsed?.success ? parsed.data : []);
  } catch {
    seen = new Set();
  }
  return seen;
}

/** Marks a report opened. */
export function markReportSeen(id: ResearchRunId): void {
  const now = read();
  if (now.has(id)) return;
  seen = new Set([...now, id].slice(-KEEP));
  try {
    localStorage.setItem(SEEN_REPORTS_KEY, JSON.stringify([...seen]));
  } catch {
    // A window that can't store keeps the marks for as long as it is open.
  }
  for (const listener of listeners) listener();
}

/** The reports this window has opened. */
export function useSeenReports(): ReadonlySet<ResearchRunId> {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    read,
    read,
  );
}
