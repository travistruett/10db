# apps/daemon/src/updates

The Inbox's Updates (built): what the builder asked to be told of and need not answer. `GET /updates` (`UpdatesDto`),
`POST /updates/read` (marks rows read or unread) and `POST /updates/fix` (files a task from a match). All three are
refused to the 10db-task skill and to screens.

- Nothing is stored but the read marks. Each request derives the rows: watchpoint matches from the runs' recorded
  readings of the last 14 days (`watched-rows.ts`, pure: one row per watchpoint and project, a task shown once by its
  newest run; a Hold match is a card instead, and a run that
  can no longer land is left out: cancelled, in a batch abandoned or closed, or failed with its task over), Radar reports of
  the last 30 days with something open to act on or try (or any open finding, for a topic set to tell every one), and
  each project's open questions a run went ahead on. A row whose reason is gone is gone.
- A reply that ended after its card closed is a row for 14 days (`cardRepliesAfterClose` in `packages/db`), only where
  its question was asked before. When a card closed is read from its `inbox.changed` events, since delivering an answer
  moves the card's own `updatedAt` again. A turn under way is left out, so the row stays as it was until it ends.
- A read mark (`readUpdateMarks`, one app setting) is the `at` of the news the builder was shown, not the time they
  looked, so what lands while a row is open stays unread. `at` moves for a new task's match and for a reviewer's
  warning or doubt, never for a second reading of the same run.
- The app reads a row only when the builder opens it: one that takes the place of a row that left stays unread, since a
  report can settle, or a question close, with nobody at the window.
- A Radar finding that asks for a version the project already has is settled as Done by `../radar/done-findings.ts`, so
  its report leaves by itself.
