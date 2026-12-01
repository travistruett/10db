# Task 1: contracts, tables and stores

Read the index's Brief and Global Constraints first. Size: Core (a pure rule table that decides what is never
asked, and a migration). Nothing calls the new stores until task 4, so behavior changes only where
`deferredProof` is read today. Those callers now set an Unprovable criterion aside, as they already do the two
BUILT kinds.

**Files:**

- `packages/contracts/src/deferred-proof.ts`: `DeferredProof.Unprovable` and its pattern table.
- `packages/contracts/src/acceptance.ts`: `CriterionStanding`, and `standing` on `AcceptanceCriterionResult`.
- `packages/contracts/src/ids.ts`: the `QaChecklistItem` id (`qci`, which no kind uses today).
- New `packages/contracts/src/qa-checklist.ts` and `packages/contracts/src/linear-loop.ts`, exported from the
  package entry. Run `pnpm --filter @10db/contracts generate` for `generated/`, never by hand.
- `packages/db/src/schema.ts`: `qaChecklistItems` and `unprovenFollowUps`.
- New `packages/db/src/store/qa-checklist.ts` and `packages/db/src/store/unproven-follow-ups.ts`, exported from the
  package entry.
- The generated migration under `packages/db/drizzle/` (`pnpm --filter @10db/db generate`; see Global Constraints
  on regenerating it last).
- `packages/db/AGENTS.md`: the store catalogue line for both tables.
- `apps/daemon/src/acceptance/read.test.ts`: extend only (below).

**Implements**, exactly (index, Interfaces): `DeferredProof`, `deferredProof`, `CriterionStanding`,
`AcceptanceCriterionResult`, `QaChecklistItemId`, `QaChecklistItemDto`, `QaChecklistQuery`,
`QaChecklistItemPatch`, `LinearLoop`, `linearLoopKey`, the two tables, `addQaChecklistSteps`, `listQaChecklist`,
`setQaChecklistItemDone`, `insertUnprovenFollowUp`, `unprovenFollowUpOf`, `fixRoundOf`.

**The pattern table (`UNPROVABLE`).** It is closed and lives beside `LATER` and `PULL_REQUEST_CHECKS`.
`deferredProof` tests it after `LATER` and before the pull request patterns. It is anchored to:

- flakes and intermittence: `flaky`, `flake(s)`, `flakiness`, `intermittent(ly)`;
- load: `under load`, `under (heavy|parallel|concurrent) …`, `with other … running`;
- repetition no single run shows: `every run`, `on its first run` together with `no rerun` or `without a retry`,
  and `\d+ (consecutive|in a row) runs`.

"Over the next N runs" stays `Later`, since it is tested first. A word alone is not enough where it has another
sense: "first run" means the first-run screen in this repo. So the first-run row needs the rerun clause beside it.
The motivating criterion, "passes on its first run, under load too, with no rerun" (spec "3.1 Every project"), must
read `Unprovable`.

`hands.ts` `handsCause` already returns undefined for any `deferredProof` kind, so an Unprovable criterion is never
a Try it step. Leave that as it is.

**Stores.**

- `addQaChecklistSteps` inserts with `onConflictDoNothing` on (workstream_id, step), in the caller's write, and
  returns the number of rows inserted.
- `listQaChecklist` joins `tasks` for `taskTitle`. It filters `goal_id IS NULL` when `goalId` is null. Order: open
  first, then by `created_at`.
- `setQaChecklistItemDone` sets `done_at` to `ctx.now` or null and returns the row. An unknown id throws
  `NotFoundError` (`packages/contracts/src/errors.ts`).
- `fixRoundOf` returns the row's `round`, or 1 when no row names the task.

**State-table rows:** C6 (the pattern half), C10 unchanged, L6 (the unique keys).

**Tests.**

- Extend the existing `it('neither sends back nor asks about a criterion only the pull request or later can show')`
  in `apps/daemon/src/acceptance/read.test.ts` with Unprovable rows. Include the motivating criterion, one of
  "flaky", one of "under load", and three near misses that must stay null: "the first-run screen shows", "under the
  loading spinner", and "every run of the wizard saves". This is a pure rule table, so it is core. Commit value
  card: `protects=unprovable criteria never reach the builder; fails_when=a pattern misses or overreaches;
  why_new=pure rule table; no_claim=the judge's desk question`.
- No store tests. Task 4's test exercises both stores through the real sweep on real SQLite.

**Spec sections:** "3.1 Every project: acceptance and Try it (ruling, 2026-12-01)", the bullet "Unprovable by anyone
at the desk".
