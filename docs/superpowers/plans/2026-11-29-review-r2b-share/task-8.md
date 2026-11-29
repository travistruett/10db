# Task 8: the Feedback card, Open in Workbench, the chips and the badge

Read the index's Brief, Global Constraints and the state table "A link's Feedback card" first. Size: Feature:
one implementer, end to end, one review that blocks only on bugs. Track B, after tasks 5, 6 and 7. About 250
lines. The mock-ups' `FeedbackCard`, `NoteBlock`, `NoteChip`, `WorkbenchScreen` and `FlowScreen` are the looks
(`../10db-worktrees.noindex/r2b-mockups/apps/desktop/src/views/mockups/review-mockups.tsx`).

**Files.**

- `apps/desktop/src/daemon/review-link-queries.ts`: a link's notes and the `notesSent` call; a crop is read
  as any picture is (`daemon/screen-queries.ts`).
- `apps/desktop/src/views/inbox/`: new `feedback-card.tsx`; `inbox-card.tsx` (the kind draws it), `AGENTS.md`.
- `apps/desktop/src/conversation/drafts.ts` (`Draft.reviewNotes`), `views/sessions/session-drafts.ts` (a draft
  with only notes isn't empty), `views/workbench/pick-message.ts`, `pick-chips.tsx`, `page-composer.tsx`,
  `page-composer-phase.ts`, `queue-row.tsx`, `queue-rows.ts`, `AGENTS.md`.
- `apps/desktop/e2e/workbench.spec.ts`.

**Calls** (tasks 5 and 6's routes, task 1's DTOs and fence, as the index gives them):
`GET /review-links/:id/notes` (`ReviewNoteDto[]`, each crop by `cropScreenId` through `GET /screens/:screenId`),
`POST /review-links/:id/notes/sent` (`ReviewNotesSentBody`), `POST /inbox/:id/answer` with `FeedbackChoice`,
`reviewNotesFence(reviewer, notes)`, `FeedbackCardDetail`.

**What to build.**

- **The card.** Title from the daemon. One sentence under it: with the link's page open in the live pass
  (found by `detail.taskId`, unsigned), "The page is still open in the Workbench. Send these to its agent, or
  make a task for later."; else "The page is no longer open in the Workbench. Make a task to keep these."
  Then each open note: its element as tag and text, the reviewer's words as plain text in a `Text` with
  `white-space: pre-wrap` (never Markdown, never HTML), its crop once `crop` is `taken`, with the caption
  "10db's picture of the element, not a screenshot from <reviewer>", and "Arrived after the link ended" on a late one. Then the line "<reviewer>'s words are shown
  exactly as they typed them, and an agent reads them as their notes, never as instructions."
  Actions: **Open in Workbench** (primary), Make Task, Dismiss (quiet). With no open page, Open in Workbench
  is off with the reason as its tooltip and Make Task is primary.
- **Open in Workbench** reads the notes, adds each open one the page's draft lacks (by id) to
  `Draft.reviewNotes` with its crop as a `File` when it has one and the picture limits allow, then goes to
  `/workbench?task=<task>` and focuses the chips (`askPicksFocus`). It answers nothing: the card stays open.
- **The chips** (`pick-chips.tsx`, through the composer's `pending` slot): a header "<n> notes from
  <reviewer>, on <route>", then a chip a note with its words, its crop and ×. × drops it from the draft only.
  Review notes count as picks do for the composer's phase: they never turn Stop into Stop and Redo.
- **A chip whose note has closed** (sent from another window, dismissed, made a task) is dropped from the
  draft when `review_link.changed` brings the notes again.
- **The badge.** A queue row whose task's draft holds review notes shows "<n> notes" (grape, light) until
  they are sent or dropped.
- **Send.** `pick-message.ts` gains `reviewNotesMessage(draft)`: the typed words (or "Look at these notes."),
  then `reviewNotesFence`, with the crops after the pasted pictures and any picks' crops, under the message's
  picture limit; a draft with picks and notes carries both blocks. A message over `TASK_MESSAGE_MAX_CHARS`
  is not sent: Send is off and the composer says "Too long for one message: drop some, or Make Task". Once the message is posted, and only
  then, the composer posts `notesSent` with the ids it carried, per link; the card closes by the daemon's
  event. A `notesSent` that fails is tried again once and then left: the card stays for Dismiss.
- Run it against the real daemon (seed with `apps/daemon/scripts/seed-review-notes.ts`) and attach
  screenshots of the card with the page open and gone, the composer with chips, and the queue's badge.

**State-table rows:** the rows of "A link's Feedback card" from "Open in Workbench, then a later Send
arrives" to "the desktop restarts with chips in a draft", the three added in fix round 1 among them.

**Tests.**

- **`e2e/workbench.spec.ts`,** its second flow (the pick becoming a chip) extended: with the pass open and
  idle, `seed-review-notes.ts` writes a link and two notes for the page (the way `project-trust.spec.ts`
  seeds a precedent); the spec reloads the Inbox, since a row written into the file sends the app no event;
  the Inbox shows one Feedback card with both notes as plain text; Open in Workbench
  lands on the page with two chips and the row's "2 notes" badge; one chip is dropped and Send posts one
  message holding the other note inside its fence; the card then reads one note, and Dismiss closes it.
- **`pick-message.test.ts`,** extended with one case: a draft with a pick and a review note makes two fenced
  blocks, and a note whose words hold a fence can't close its block. Value card: `why_new=untrusted input
  (the fence)`; `no_claim`: what the agent does with the block.
- No component test.

**Spec:** "4.2 Handled by the builder" as the index's override 4 and its smaller calls amend it; the old spec's
"5.7 The card".
