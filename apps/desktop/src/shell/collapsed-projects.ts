import { z } from 'zod';

// The projects and sessions the builder folded away in a panel, kept per window in `localStorage` under a key of
// their own. The read and the write are the only effects, each in try/catch.

/** Sessions' stored key. */
export const SESSIONS_COLLAPSED_KEY = 'tendb.sessions.collapsed';
/** The sessions folded over those nested in them, by row key. */
export const SESSIONS_FOLDED_KEY = 'tendb.sessions.folded';
export const RADAR_COLLAPSED_KEY = 'tendb.radar.collapsed';

const Stored = z.array(z.string());

/** Folded ids: a project's id, or another folder's own name (Radar's "Across projects"). */
export function readCollapsed(key: string): ReadonlySet<string> {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return new Set();
    // Stored JSON from this window's own writes; the schema checks it all the same.
    const parsed = Stored.safeParse(JSON.parse(raw));
    return new Set(parsed.success ? parsed.data : []);
  } catch {
    return new Set();
  }
}

export function writeCollapsed(key: string, collapsed: ReadonlySet<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify([...collapsed]));
  } catch {
    // A window that can't store keeps the fold for as long as it is open.
  }
}
