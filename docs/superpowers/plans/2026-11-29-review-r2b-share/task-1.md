# Task 1: the contracts, the Feedback kind, the event, the fence, two columns

Read the index's Brief and Global Constraints first. Size: Core (data, a migration's schema). Track A, first;
runs beside task 2, which merges after it. About 210 lines.

**Files.**

- `packages/contracts/src/review.ts`, `states.ts` (`InboxKind.Feedback`), `task-screens.ts`
  (`ScreenKind.Review`), `events.ts`
  (`EventType.ReviewLinkChanged` and its data schema, as `pass-events.ts` declares one), `protocol.ts` (17),
  `json-schema.ts`, `index.ts`; new `pick-fence.ts`; the generated files.
- `packages/contracts/src/entities.ts`: export `GuestBrowserHost`.
- `packages/db/src/schema.ts`, `store/review-links.ts` and every caller of `toReviewLinkDto`; one provisional
  migration from `drizzle-kit generate`.
- `apps/daemon/src/review-preview/guest-preview.ts`, read: its generation writes all go through
  `setReviewGeneration`. One that doesn't is moved to it, so the dialog's steps see it.
- Every exhaustive switch and table over `InboxKind` that the typecheck names: in the daemon
  (`inbox/service.ts`, `linear/reporter-events.ts`, `runner/runner.ts`, `delivery/stale-cards.ts`), the store
  (`human-touch.ts`, `waiting-on.ts`), contracts (`inbox-rows.ts`) and the desktop (`views/inbox/kind-icons.ts`,
  `decision-line.ts`, `permission-labels.ts`, `open-inbox.tsx`, `inbox-card.tsx`, `desktop/tauri.ts`,
  `views/factory/needs-you-panel.tsx`). `grep -rn 'InboxKind.Watchpoint'` lists them.
- `apps/desktop/src/views/workbench/pick-message.ts`: imports `fenceFor` from contracts; its own copy goes.
- `apps/daemon/src/review-links/links.ts` and `apps/daemon/test/review-links.test.ts`: `expiresIn` in place of
  `expiresInDays`, and `url` in `NewReviewLink`, so Create stores the address in its one write; nothing more.

**Implements:** the index's "Contracts (task 1)" and "Rows (task 1)", as written there.

**What to build.**

- **The contracts,** exactly as the index's block. `Route`, `NoteText`, `Generation`, `Timestamp` and `V` are
  the file's own. The picker's messages are plain types, with no schema. `extendedExpiry` is pure.
- **`toReviewLinkDto(db, row)`,** the index's signature: `progress` from the newest generation's row
  (Copying until `review_sha` is set, Building until `built_at`, Starting until the generation is Live, then
  Checking; null unless the link is Creating), `pageLabel` from the task's page area (`pageLabel` over its
  `AreaDef`, else the task's title), `openNotes` by count, `feedbackCardId` from the link's open Feedback
  card (none exists until task 5).
- **The event comes from the store.** Each function the index's Rows section names emits
  `review_link.changed` with `ctx.emit`, as `insertTaskScreen` emits `task.screen_added`. Tasks 3, 5 and 6
  publish nothing themselves.
- **`expiresIn`.** `links.ts` turns it into milliseconds from one table beside `DAY_MS`. No other behavior of
  Create changes here.
- **The Feedback kind** is declared and compiles. Where a switch needs words, use: label "Feedback", icon
  `IconMessage2`, the decision line "Read the notes and send them on". `inbox-card.tsx` draws its title and
  body as a plain card until task 8. It is a builder card that holds no task, lane or page: it joins none of
  the "waits on" or "blocks" lists.
- **The picture kind** is declared and compiles. A `review` picture is left out of every list that names its
  kinds today (before and after, a turn's, a lane's); tasks 6 and 8 write and draw it.
- **The fence** moves: `fenceFor` as it is in `pick-message.ts`, `pickFence(label, body)` as the last four
  lines of `picksMessage` build it, and `reviewNotesFence`, whose body is one entry a note:
  `[note n] <tag> "<element text>"` (or `[note n] no element`), `route:`, and `words:` with the note's text,
  newlines indented. `picksMessage` calls `pickFence`; its output is unchanged, which
  `pick-message.test.ts` holds.
- **The columns** and the store functions, with the index's signatures. `review_notes.crop_state` defaults to
  `none`. `endReviewLink`, and `setReviewLinkState` to Failed, set `url` null in the same write.
- **The provisional migration** is generated here so later tasks' tests have the columns. Task 9 deletes it and
  generates the real one. Never start a daemon from this branch on the builder's data directory.

**State-table rows:** none; the Share table's `progress` row is the rule `toReviewLinkDto` follows.

**Tests.**

- `packages/contracts/src/review.test.ts`, extended with one test: `reviewNotesFence` over a note whose text
  holds a run of five backticks and a line reading as a closing fence gives one block nothing in it closes;
  `extendedExpiry` never answers a time before the link's own expiry (a 30-day link on its first day) and
  never one past 30 days from `createdAt`.
  Value card: `why_new=untrusted input (a parser)`; `no_claim`: what an agent does with a fenced note.
- The migration tests run as they are.

**Spec:** "8. Data and contracts"; "3.2 Open, select and send" (Select); the old spec's "5.7 The card" (the
fence lives in contracts).
