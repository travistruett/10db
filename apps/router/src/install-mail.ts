import {
  MailAnswer,
  MailBatch,
  REVIEW_V,
  ReviewNoteStatus,
  type MailAckBody,
  type PutNoteStatusBody,
  type ReviewNoteId,
} from '@10db/contracts';
import { answer, iso, NO_CONTENT, NOT_FOUND, type ControlAnswer } from './control-answer';
import { notePick, type NoteRow } from './install-store';

// The Mac's pull of the notes and its answers for each. The router never deletes a note the Mac has
// answered neither way; a refused note is undelivered and never offered again.

/** Every note the Mac has answered neither way, revoked or ended links' included. */
export function mail(sql: SqlStorage): ControlAnswer {
  const rows = sql
    .exec<NoteRow>('SELECT * FROM notes WHERE answer IS NULL ORDER BY received_at, seq LIMIT 400')
    .toArray();
  const batch = MailBatch.parse({
    v: REVIEW_V,
    notes: rows.map((row) => ({
      v: REVIEW_V,
      id: row.id,
      label: row.label,
      sendId: row.send_id,
      generation: row.generation,
      receivedAt: iso(row.received_at),
      route: row.route,
      pick: notePick(row),
      text: row.text,
    })),
  });
  return answer(200, batch);
}

/** `applied` marks a note received; `refused` marks it undelivered. Either way it is never offered again. */
export function ack(sql: SqlStorage, body: MailAckBody): ControlAnswer {
  for (const given of body.answers) {
    const status =
      given.answer === MailAnswer.Applied
        ? ReviewNoteStatus.Received
        : ReviewNoteStatus.Undelivered;
    sql.exec(
      'UPDATE notes SET answer = ?, status = ? WHERE id = ? AND answer IS NULL',
      given.answer,
      status,
      given.id,
    );
  }
  return NO_CONTENT;
}

export function noteStatus(
  sql: SqlStorage,
  id: ReviewNoteId,
  body: PutNoteStatusBody,
): ControlAnswer {
  const found = sql.exec('SELECT 1 FROM notes WHERE id = ?', id).toArray();
  if (found.length === 0) return NOT_FOUND;
  sql.exec(
    'UPDATE notes SET status = ?, version = COALESCE(?, version), reply = COALESCE(?, reply) WHERE id = ?',
    body.status,
    body.version ?? null,
    body.reply ?? null,
    id,
  );
  return NO_CONTENT;
}
