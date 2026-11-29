# Task 1: the contracts, the Feedback kind, the event, the fence, two columns

Read the index's Brief and Global Constraints first. Size: Core (data, a migration's schema). Track A, first;
runs beside task 2. About 220 lines.

**Files.**

- `packages/contracts/src/review.ts`, `states.ts` (`InboxKind.Feedback`), `task-screens.ts`
  (`ScreenKind.Review`), `events.ts`
  (`EventType.ReviewLinkChanged` and its data schema, as `pass-events.ts` declares one), `protocol.ts` (17),
  `json-schema.ts`, `index.ts`; new `pick-fence.ts`; the generated files.
- `packages/db/src/schema.ts`, `store/review-links.ts`; one provisional migration from `drizzle-kit generate`.
- Every exhaustive switch and table over `InboxKind` that the typecheck names: in the daemon
  (`inbox/service.ts`, `linear/reporter-events.ts`, `runner/runner.ts`, `delivery/stale-cards.ts`), the store
  (`human-touch.ts`, `waiting-on.ts`), contracts (`inbox-rows.ts`) and the desktop (`views/inbox/kind-icons.ts`,
  `decision-line.ts`, `permission-labels.ts`, `open-inbox.tsx`, `inbox-card.tsx`, `desktop/tauri.ts`,
  `views/factory/needs-you-panel.tsx`). `grep -rn 'InboxKind.Watchpoint'` lists them.
- `apps/desktop/src/views/workbench/pick-message.ts`: imports `fenceFor` from contracts; its own copy goes.
- `apps/daemon/src/review-links/links.ts` and `apps/daemon/test/review-links.test.ts`: `expiresIn` in place of
  `expiresInDays`, nothing more.

**Implements:** the index's "Contracts (task 1)" and "Rows (task 1)", as written there.

**What to build.**

- **The contracts,** exactly as the index's block. `Route`, `NoteText`, `Generation`, `Timestamp` and `V` are
  the file's own. `ReviewLinkDto`'s new fields are required, so `toReviewLinkDto` fills them: `progress` from
  the newest generation's row (the index's Share table names the rule), `pageLabel` from the task's page area
  (`pageLabel` over its `AreaDef`, else the task's title), `openNotes` by count, `feedbackCardId` null until
  task 5.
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
- **The columns** and the store functions the index lists. `review_notes.crop_state` defaults to `none`.
  `endReviewLink` sets `url` null in its write.
- **The provisional migration** is generated here so later tasks' tests have the columns. Task 9 deletes it and
  generates the real one. Never start a daemon from this branch on the builder's data directory.

**State-table rows:** none; the Share table's `progress` row is the rule `toReviewLinkDto` follows.

**Tests.**

- `packages/contracts/src/review.test.ts`, extended with one test: `reviewNotesFence` over a note whose text
  holds a run of five backticks and a line reading as a closing fence gives one block nothing in it closes; a
  `PickerMessage` with an unknown `v`, a 501-character selector or an id outside `REVIEW_PICK_ID` fails.
  Value card: `why_new=untrusted input (a parser)`; `no_claim`: what an agent does with a fenced note.
- The migration tests run as they are.

**Spec:** "8. Data and contracts"; "3.2 Open, select and send" (Select); the old spec's "5.7 The card" (the
fence lives in contracts).
