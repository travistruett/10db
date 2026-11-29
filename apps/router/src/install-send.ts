import {
  REVIEW_LINK_SENDS_MAX,
  REVIEW_V,
  ReviewNoteStatus,
  ShellSendAnswer,
  type ReviewSend,
} from '@10db/contracts';
import { randomBase32 } from './encoding';
import { standing, type Reviewer, type Standing } from './install-reviewer';
import type { NoteRow } from './install-store';
import type { SessionClaims } from './session-token';

// A reviewer's Send: at most 8 notes (the contract) and 64 KB (the Worker, on the bytes), 10 Sends an hour
// and 50 in all for the link.

const SENDS_PER_HOUR = 10;

export type SendResult = Standing<ShellSendAnswer> | { kind: 'over_limit' };

/** Stores a Send's notes as `sent`; a repeated `sendId` stores nothing and answers the stored notes. */
export function takeSend(at: Reviewer, claims: SessionClaims, send: ReviewSend): SendResult {
  const found = standing(at, claims.label, claims.session, claims.epoch);
  if (found.kind !== 'ok') return found;
  const { label } = claims;
  const answer = (rows: Pick<NoteRow, 'id' | 'status'>[]): SendResult => ({
    kind: 'ok',
    value: ShellSendAnswer.parse({
      v: REVIEW_V,
      notes: rows.map((row) => ({ id: row.id, status: row.status })),
    }),
  });
  const stored = at.sql
    .exec<Pick<NoteRow, 'id' | 'status'>>(
      'SELECT id, status FROM notes WHERE label = ? AND send_id = ? ORDER BY seq',
      label,
      send.sendId,
    )
    .toArray();
  const seen = at.sql
    .exec('SELECT 1 FROM sends WHERE label = ? AND send_id = ?', label, send.sendId)
    .toArray();
  if (seen.length > 0) return answer(stored);
  const counts = at.sql
    .exec<{ total: number; recent: number }>(
      'SELECT COUNT(*) AS total, COALESCE(SUM(at > ?), 0) AS recent FROM sends WHERE label = ?',
      at.now - 3_600_000,
      label,
    )
    .one();
  if (counts.total >= REVIEW_LINK_SENDS_MAX || counts.recent >= SENDS_PER_HOUR)
    return { kind: 'over_limit' };
  at.sql.exec(
    'INSERT INTO sends (label, send_id, at) VALUES (?, ?, ?)',
    label,
    send.sendId,
    at.now,
  );
  const rows = send.notes.map((note, seq) => {
    const id = randomBase32(16);
    at.sql.exec(
      `INSERT INTO notes (id, label, send_id, seq, generation, received_at, route, pick, text, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      label,
      send.sendId,
      seq,
      found.value.generation,
      at.now,
      note.route,
      note.pick === null ? null : JSON.stringify(note.pick),
      note.text,
      ReviewNoteStatus.Sent,
    );
    return { id, status: ReviewNoteStatus.Sent };
  });
  return answer(rows);
}
