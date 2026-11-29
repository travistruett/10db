# Task 6: the mailbox pull and its answers; retention

Read the index's Brief, Global Constraints and the state table "The mailbox pull" first. Size: Core (untrusted
input, recovery). Track B, after task 4 is merged; runs beside task 5 and merges after it. About 130 lines.

**Files.**

- `apps/daemon/src/review-links/`: `control-client.ts` (`mail`, `ackMail`); new `mailbox.ts`;
  `router-connection.ts` (the pull before Disconnect); `index.ts`; `AGENTS.md`.
- `apps/daemon/src/daemon/start.ts`: make the `Mailbox`, wire `DoorHost.onMail` and `Tunnel.onRunning` to
  `pull`, `start()` and `stop()`.
- New test: `apps/daemon/src/review-links/mailbox.test.ts`.

**Implements** (quoted at the end): `Mailbox`, `mail`, `ackMail`. **Calls:** the control API's `GET /mail` and
`POST /mail/ack` (the R1 index's table); `ReviewNote`, `MailAnswer`, `MailRefusal`, `MailAckBody`
(`packages/contracts/src/review.ts`); task 2's store; `DoorHost.onMail` (R1); `Tunnel.onRunning` (task 4).

**What to build.**

- **`mail`** parses the envelope loosely (`{ v, notes: unknown[] }`, at most `REVIEW_MAIL_MAX`), not as a
  `MailBatch`: one bad note must not refuse the batch. **`ackMail`** sends a `MailAckBody`.
- **`pull`,** one at a time; a call during one owes one more. Only while a router is connected and a link row
  exists. For each entry, in the batch's order:
  1. Read its `id` alone against `ReviewNoteId`. Unreadable: count it, answer nothing.
  2. Parse it as a `ReviewNote`. A failure is `refused: malformed`.
  3. Find the link by the note's label in the Mac's rows. None is `refused: unknown_link`. The link, its
     limits and its expiry are the row's; nothing else in the note is believed.
  4. A row with this id exists: `applied`, no write.
  5. The limits, counted from the Mac's rows: at most `REVIEW_SEND_NOTES_MAX` notes in one `sendId`, and 50
     Sends in all for the link (a `sendId` already seen is not a new Send). Over either is
     `refused: over_limit`. The hourly rate is the router's alone (`apps/router/src/install-send.ts`): the
     Mac sees a night's backlog arrive at once, and a refused note is undelivered for good.
  6. One write inserts the `review_notes` row: the router's id, the link, `send_id`, `generation`, `route`,
     `pick`, `text`, `received_at` from the Mac's clock, `state` received, and `late` when the link has ended.
     Then `applied`.
  - After the batch, one `POST /mail/ack` with every answer. A batch of `REVIEW_MAIL_MAX` pulls again at once.
  - A log line names the counts by answer and a correlation id: never a note's text, route or pick.
- **`start()`** pulls once and then every 15 minutes on the injected clock. The door's `mail` line and
  `onRunning` call `pull`.
- **Before Disconnect.** `router-connection.ts` takes `pullMail?: () => Promise<void>` and awaits it, 10 s at
  most, before task 5's `endLinks`.
- **Retention,** on the same 15-minute timer, after its pull has ended: a link Ended more than 30 days ago is
  deleted with its notes and generations, once the router has been told.
- Nothing reads a note yet: the card is R2b's, triage R4's. A `late` note is never triaged.

**State-table rows:** every row of "The mailbox pull".

**Tests.**

- **`review-links/mailbox.test.ts`,** a real SQLite file, with the control client's `fetch` replaced (the
  network is the boundary), one file, two tests.
  1. Applies once: a batch with one good note writes one row and answers `applied`; the same batch again
     writes nothing and answers `applied`; a pull whose ack call throws leaves the row, and the next pull
     answers `applied` again. Value card: `why_new=recovery`; `no_claim`: the router's side of the answer.
  2. Refuses what it can't take: an entry with 4,001 characters of text is `malformed`; a good note for a label
     no row has is `unknown_link`; the fifty-first Send of a link is `over_limit`, and twenty Sends pulled in one
     batch are all applied; a note for an ended link is
     written `late`; none of the three refusals writes a row, and a bad entry beside a good one doesn't stop the
     good one. Value card: `why_new=untrusted input`; `no_claim`: what the router does with `refused`.
- The pull through the real door's `mail` line is not tested here: R2b's e2e sends a note end to end.

**Until this lands,** a Send stays `sent` at the router.

**Spec:** "4.1 Push, pull and crops" (Push and Pull); "3.2 Open, select and send" (the limits); "5. Revoke,
retention and operations" (Retention); "6. Trust and limits" (Untrusted input); "8. Data and contracts" (the
router's ids); "9. Tests and docs" (Recovery).

## Quoted from the index

The index is the source; these are copied from it word for word.

```ts
// control-client.ts gains, one function a call (the R1 index's control API table, rows 5 to 7 and 9):
createLink, putLink, checkLink, mail, ackMail

// mailbox.ts
export interface Mailbox { pull(): Promise<void>; start(): void; stop(): void; }
```
