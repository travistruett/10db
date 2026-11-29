import { endLink, type LinkRow } from './install-store';

// The object's alarm: a link past its expiry ends (its sessions go at once); an ended link's answered
// notes go 7 days after it ended, and the link itself once no note is left. A note the Mac has answered
// neither way is never deleted here.

const RETENTION_MS = 7 * 24 * 3_600_000;

export function sweep(sql: SqlStorage, now: number): void {
  const expired = sql
    .exec<Pick<LinkRow, 'label' | 'expires_at'>>(
      'SELECT label, expires_at FROM links WHERE ended_at IS NULL AND expires_at <= ?',
      now,
    )
    .toArray();
  for (const link of expired) endLink(sql, link.label, link.expires_at);
  const cutoff = now - RETENTION_MS;
  sql.exec(
    `DELETE FROM notes WHERE answer IS NOT NULL
       AND label IN (SELECT label FROM links WHERE ended_at IS NOT NULL AND ended_at <= ?)`,
    cutoff,
  );
  sql.exec(
    `DELETE FROM sends WHERE label IN (SELECT label FROM links WHERE ended_at IS NOT NULL AND ended_at <= ?)
       AND label NOT IN (SELECT label FROM notes)`,
    cutoff,
  );
  sql.exec(
    `DELETE FROM links WHERE ended_at IS NOT NULL AND ended_at <= ?
       AND label NOT IN (SELECT label FROM notes)`,
    cutoff,
  );
  sql.exec('DELETE FROM tickets WHERE expires_at <= ?', now);
}

/**
 * When the alarm should next run; null when nothing is waiting on time. A link held only by unanswered
 * notes waits on the Mac's answer, not on time.
 */
export function nextAlarm(sql: SqlStorage): number | null {
  const row = sql
    .exec<{ expiry: number | null; retention: number | null }>(
      `SELECT
         (SELECT MIN(expires_at) FROM links WHERE ended_at IS NULL) AS expiry,
         (SELECT MIN(ended_at) FROM links WHERE ended_at IS NOT NULL AND (
            EXISTS (SELECT 1 FROM notes WHERE notes.label = links.label AND notes.answer IS NOT NULL)
            OR NOT EXISTS (SELECT 1 FROM notes WHERE notes.label = links.label))) AS retention`,
    )
    .one();
  const times = [row.expiry, row.retention === null ? null : row.retention + RETENTION_MS].filter(
    (time): time is number => time !== null,
  );
  return times.length === 0 ? null : Math.min(...times);
}
