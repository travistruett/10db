import { ReviewPick, ShellNoteDto, type ReviewLabel } from '@10db/contracts';

// The install object's SQLite tables and the reads several of its calls share. Times are unix
// milliseconds. A note keeps `answer` null until the Mac answers it, and such a note is never deleted.

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS install (
    id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, door_key TEXT, tunnel_id TEXT NOT NULL,
    dns_record_id TEXT NOT NULL, hostname TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS links (
    label TEXT PRIMARY KEY, secret_hash TEXT NOT NULL, password_hash TEXT, password_salt TEXT,
    expires_at INTEGER NOT NULL, generation INTEGER NOT NULL, epoch INTEGER NOT NULL,
    builder TEXT NOT NULL, reviewer TEXT NOT NULL, ended_at INTEGER,
    wrong_count INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, label TEXT NOT NULL, epoch INTEGER NOT NULL, started_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS tickets (
    hash TEXT PRIMARY KEY, label TEXT NOT NULL, session TEXT NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sends (
    label TEXT NOT NULL, send_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (label, send_id))`,
  `CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY, label TEXT NOT NULL, send_id TEXT NOT NULL, seq INTEGER NOT NULL,
    generation INTEGER NOT NULL, received_at INTEGER NOT NULL, route TEXT NOT NULL, pick TEXT,
    text TEXT NOT NULL, status TEXT NOT NULL, answer TEXT, version INTEGER, reply TEXT)`,
] as const;

export interface InstallRow extends Record<string, SqlStorageValue> {
  id: string;
  token_hash: string;
  door_key: string | null;
  tunnel_id: string;
  dns_record_id: string;
  hostname: string;
}

export interface LinkRow extends Record<string, SqlStorageValue> {
  label: string;
  secret_hash: string;
  password_hash: string | null;
  password_salt: string | null;
  expires_at: number;
  generation: number;
  epoch: number;
  builder: string;
  reviewer: string;
  ended_at: number | null;
  wrong_count: number;
  retry_at: number;
}

export interface NoteRow extends Record<string, SqlStorageValue> {
  id: string;
  label: string;
  send_id: string;
  seq: number;
  generation: number;
  received_at: number;
  route: string;
  pick: string | null;
  text: string;
  status: string;
  answer: string | null;
  version: number | null;
  reply: string | null;
}

export function installRow(sql: SqlStorage): InstallRow | null {
  return sql.exec<InstallRow>('SELECT * FROM install LIMIT 1').toArray()[0] ?? null;
}

export function linkRow(sql: SqlStorage, label: string): LinkRow | null {
  return sql.exec<LinkRow>('SELECT * FROM links WHERE label = ?', label).toArray()[0] ?? null;
}

/** A link a reviewer can still use: made, not ended, not past its expiry. */
export function isLive(link: LinkRow | null, now: number): link is LinkRow {
  return link !== null && link.ended_at === null && link.expires_at > now;
}

export function notePick(row: NoteRow): ReviewPick | null {
  return row.pick === null ? null : ReviewPick.parse(JSON.parse(row.pick));
}

export function shellNote(row: NoteRow): ShellNoteDto {
  return ShellNoteDto.parse({
    id: row.id,
    text: row.text,
    status: row.status,
    ...(row.version === null ? {} : { version: row.version }),
    ...(row.reply === null ? {} : { reply: row.reply }),
  });
}

export function linkNotes(sql: SqlStorage, label: ReviewLabel): ShellNoteDto[] {
  return sql
    .exec<NoteRow>('SELECT * FROM notes WHERE label = ? ORDER BY received_at, seq LIMIT 400', label)
    .toArray()
    .map(shellNote);
}

/** Ends a link: its sessions and tickets go at once; its notes stay. */
export function endLink(sql: SqlStorage, label: string, at: number): void {
  sql.exec('UPDATE links SET ended_at = ? WHERE label = ? AND ended_at IS NULL', at, label);
  dropSessions(sql, label);
}

export function dropSessions(sql: SqlStorage, label: string): void {
  sql.exec('DELETE FROM sessions WHERE label = ?', label);
  sql.exec('DELETE FROM tickets WHERE label = ?', label);
}
