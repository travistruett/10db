# Task 7: the migration, generated last; the docs; the live check by hand

Read the index's Brief and Global Constraints first. Size: Core (a migration). Track A, last of all: after
every other task is merged. About 60 lines of generated SQL, and docs.

**Files.**

- `packages/db/drizzle/`: task 2's provisional file, its snapshot and its journal entry are replaced by one
  generated file. Nothing else under `drizzle/` changes.
- `docs/architecture/db-storage.md`: the three stores and the project's guest columns.
- `docs/security.md` and `docs/architecture/03-trust-boundaries.md`: a link's guest server (what the sandbox
  confines, the narrowed loopback claim, who may make a link).
- New guide, `docs/review-guest-mode.md`: writing a project's guest commands and adapter.
- Module notes, checked against the code as merged: `review-links/`, `review-preview/`, `review-door/`,
  `review-tunnel/`, `pass/` (the review ref), `git/`.

**What to do, in this order.**

1. **Merge `main` into the integration branch for the last time** and resolve. If `main` brought a migration,
   take its `drizzle/` files as they are.
2. **Check that no other open pull request adds a migration.** For each open pull request
   (`gh pr list --state open --json number,headRefName,title`), list its files
   (`gh pr view <n> --json files --jq '.files[].path'`) and look for a path under `packages/db/drizzle/`. If
   one does: stop, name the pull request in the report, and leave the provisional file in place. The
   coordinator decides who goes first; this card is finished after that one merges and step 1 is run again.
   Check too that the integration pull request (#1071) is a draft with no auto-merge
   (`gh pr view 1071 --json isDraft,autoMergeRequest`); if it could merge by itself, stop and report.
3. **Regenerate.** `packages/db/AGENTS.md`'s "never delete or regenerate a migration" is about a migration
   `main` has shipped; the provisional file never reached `main`, so no database but a test's has run it. Delete the provisional migration's `.sql`, its snapshot in `drizzle/meta/` and its entry in
   `_journal.json` (only those three; a migration `main` has is never touched). Run
   `pnpm --filter @10db/db generate`. Read the new file: it holds `CREATE TABLE` for the three tables, their
   indexes and `ALTER TABLE projects ADD` for the guest columns, and no table rebuild. A rebuild means a
   column lost its default or became NOT NULL; fix `schema.ts` with a note to the coordinator (it is task 2's
   file) and generate again.
4. `pnpm --filter @10db/db drift` is clean, and the existing migration tests pass.
5. **The docs** above. The guide covers: the four commands and what each is run with (`TENDB_APP_URL`,
   `TENDB_GUEST_ID`, `TENDB_REVIEW_GENERATION`, `TENDB_REVIEW_SHELL_ORIGIN`); the sandbox each runs under and
   the old spec's settings text, in those words; build-time values without `.env` (`.env.guest.example`); the
   adapter's four fields; updating the Mac before the Worker (a new Worker reads an old door's unmarked 401
   as the app's); what task 3 found `next build` needs in a worktree; how to set them through the
   project's API until the settings page exists.
6. **The live check, by hand, only after step 3, when a router is deployed and this Mac is connected** (R1's
   task 8). A `.dev/data` database that ran the provisional migration is deleted first. With the UI
   token: set guest commands on one project with an open pass; `POST /review-links`; wait for Ready; open the
   URL in a browser and see the page framed; send a note from the shell and see its `review_notes` row and
   "Arrived" on reload; `DELETE` the link and see "This link has ended". Record what was seen, with the link's
   label and no secret, in the report. If no router is deployed or the Mac isn't connected, say so in the
   report and skip it: nothing is created at Cloudflare for this card.

**State-table rows:** none.

**Tests.** None new: the existing migration tests cover the file.

**Until this lands,** the integration branch carries a migration that must not reach `main`.

**Spec:** "8. Data and contracts" (One migration per milestone); "9. Tests and docs" (Docs, R2a); root
`AGENTS.md`, "A branch generates its migrations last"; `packages/db/AGENTS.md`, "From `v0.1.0` on, migrations
are forward-only".
