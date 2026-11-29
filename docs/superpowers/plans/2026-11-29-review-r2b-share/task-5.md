# Task 5: notes open and extend the Feedback card; Make Task, Dismiss, `notesSent`

Read the index's Brief, Global Constraints and the state table "A link's Feedback card" first. Size: Core
(untrusted input, recovery). Track A, after task 3; runs beside task 7. About 240 lines.

**Files.**

- `apps/daemon/src/review-links/`: new `feedback-card.ts`; `mailbox.ts`, `links.ts`, `index.ts`, `AGENTS.md`.
- `apps/daemon/src/inbox/service.ts` (the option `onFeedbackAnswerInWrite`, called in the answer's write for a
  Feedback card as `onFlagAnswerInWrite` is for a flag) and `apps/daemon/src/daemon/start.ts` (it passes
  `applyFeedbackAnswer`).
- `apps/daemon/src/api/app.ts` (the two routes; `ReviewLinkRoutes` gains `notes` and `notesSent`),
  `screens/render-access.ts`, `screens/dev-ui-access.ts`.
- New `apps/daemon/scripts/seed-review-notes.ts` (task 8's e2e runs it).
- Tests: `apps/daemon/test/review-links.test.ts`, and two rows in task 3's principals test.

**Implements** (from the index, word for word):

```ts
// feedback-card.ts
/** In the write that stored a note: opens the link's Feedback card, or recounts the open one. */
export function raiseFeedbackCard(ctx: WriteContext, link: ReviewLinkRow): InboxItemDto;
/** Closes the card when the link has no open note left, writing `resolution` to `detail[CARD_RESOLUTION]` as
 *  `InboxService` does for a card it closes; recounts it otherwise. */
export function settleFeedbackCard(ctx: WriteContext, link: ReviewLinkRow, resolution: string): void;
/** `InboxService.answer`'s hook for a Feedback card: Make Task or Dismiss, in the answer's write. */
export function applyFeedbackAnswer(ctx: WriteContext, card: InboxItemDto, choice: FeedbackChoice): void;
// inbox/service.ts: the service's options gain, beside `onFlagAnswerInWrite`
onFeedbackAnswerInWrite?(ctx: WriteContext, card: InboxItemDto, choice: FeedbackChoice): void;
// links.ts: ReviewLinks gains
notes(id: ReviewLinkId): ReviewNoteDto[];
notesSent(id: ReviewLinkId, body: ReviewNotesSentBody): ReviewLinkDto;
```

**Calls:** task 1's `FeedbackCardDetail`, `FeedbackChoice`, `reviewNotesFence`, `listOpenReviewNotes`,
`closeReviewNotes`; `insertInboxItem`, `updateInboxItem`, `insertTask` (`@10db/db`);
`decidedByBuilder(BuilderOwns…)` and `CardTier` (`../inbox`).

**What to build.**

- **The card** (`watchpoints/card.ts` is the model for a kind with its own raiser). Kind `Feedback`, tier
  `ask`, the builder's (product and taste), closed by its answer. One open card a link, found by
  `detail.linkId` among open Feedback cards. Title: "<reviewer> left <n> note(s) on <page label>". Body, one
  sentence: "The page is still open in the Workbench. Send these to its agent, or make a task for later."
  (task 8 swaps it when the page is gone). `detail` is `FeedbackCardDetail`; it holds no note text. Options:
  `make_task`, `dismiss`. Its `targets` is `[]`: a target needs a workstream, and the card has none. It names the link's project,
  and its task only in `detail`, and holds nothing: no task, lane or page waits on it.
- **In the mailbox's write** that inserts a note (a late one too), `raiseFeedbackCard` runs: no open card
  opens one (`inbox.opened`, so it notifies once); an open one has its title and `detail.notes` rewritten in
  place with `updateInboxItem` and publishes no `inbox.opened`. `review_link.changed` is the store's, from
  `insertReviewNote`.
  Nothing but the count is logged.
- **Dismiss** closes every open note of the link and resolves the card. **Make Task** inserts one task with
  `insertTask` (no column given, so the Icebox; title "Review notes from <reviewer> on <page label>";
  description: one line naming the link's page and route, then `reviewNotesFence`; the page task's areas),
  closes the notes and resolves the card with the task's id in its resolution. Both run in the answer's
  write. No open note left when it runs is a `ConflictError`.
- **`notes(id)`** answers every note of the link, open first, oldest first. **`notesSent`** closes the named
  notes that are the link's and open, passes over the rest, and calls `settleFeedbackCard` ("Sent to the
  page's agent"). Routes: `GET /review-links/:id/notes`, `POST /review-links/:id/notes/sent`, builder-only,
  the GET classified.
- **Retention** (the mailbox's timer): the write that deletes a link and its notes resolves its open card.
- **`toReviewLinkDto`'s `feedbackCardId`** is filled from the open card.
- **`seed-review-notes.ts`,** after `seed-precedent.ts`: `<database> <json>` naming a project and a page's
  task; writes, into the database file of an idle daemon, one Ended link for that page and two notes (one with
  a pick, one words only) through `insertReviewLink`, `insertReviewNote` and `raiseFeedbackCard`, the
  functions the daemon uses.

**State-table rows:** every row of "A link's Feedback card" that names the daemon (the desktop's are task 8's).

**Tests.**

- **`test/review-links.test.ts`,** one new test on its harness: a Send posted to the stand-in's shell API for
  a Ready link reaches the Mac through the door's `mail` line; one Feedback card is open with one note and one
  `inbox.opened` was published; a second Send recounts the same card with no second `inbox.opened`;
  `notesSent` for one note leaves the card open with the other, and for the other resolves it; a third Send
  then opens a new card; Make Task on it files one Icebox task whose description holds the note inside a fence
  the note's own backticks don't close; a Failed link's row holds no address. Value card: `why_new=recovery and untrusted input`; `no_claim`: what
  the Inbox draws.

- **The principals,** no new test: `GET /review-links/:id/notes` and `POST /review-links/:id/notes/sent`
  join task 3's principals test as two rows.

**Spec:** "4.1 Push, pull and crops" (Pull); "4.2 Handled by the builder" as the index's override 4 and
its smaller calls amend it; the old spec's "5.7 The card"; "6. Trust and limits" (Untrusted input; Nothing waits
on the builder).
