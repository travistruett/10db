# Task 10: merge `main`, renumber migrations, one real story end to end, pull request

**Size:** Core (migrations). Migrations are forward-only (`v0.1.0` is released): never regenerate the baseline.

## Steps

1. Wait until task 1's pull request (`fix/pictures-live-noise`) has merged and no other open pull request adds
   migrations (`gh pr list`, and their diffs under `packages/db/drizzle/`). Merge `origin/main` into
   `feat/pictures-steps`.
2. **Renumber, only if `main` took the branch's numbers** (the journal `packages/db/drizzle/meta/_journal.json`
   conflicts, or two migrations share an index). The repo renumbers by dropping the branch's own migrations and
   generating them again after the base's, one `generate` per migration in journal order, as 10db's own base update
   does (`decisions/2026-11-04-a-base-merge-carries-a-batchs-migrations-over.md`):
   1. Take `main`'s `packages/db/drizzle/` whole (`git checkout origin/main -- packages/db/drizzle`), which removes
      the branch's two SQL files, their snapshots and journal entries.
   2. Keep the branch's final `schema.ts` aside. Put back only the first step's schema (the `format` column and the
      `task_page_reports` columns added, `before_id` still not null), and run
      `pnpm --filter @10db/db generate --name page_stories_and_composite_format`.
   3. Restore the final `schema.ts` and run `pnpm --filter @10db/db generate --name composite_before_optional`.
   4. Check the journal holds `main`'s tags, then these two names, in order. Diff the new SQL against the old: only
      the numbers may differ. Commit `packages/db/drizzle/` and the schema as one `chore(db): renumber …` commit.
   If `main` took no numbers, change nothing. Never edit a generated migration by hand.
3. Regenerate `packages/contracts/generated/` if it drifted. Read the pictures, mcp and daemon notes once against the
   code, and fix what the cards' edits left stale. A repo test checks that every decision file the notes cite exists.
4. Run the checks:
   - `pnpm exec vitest related` over the changed files;
   - typecheck and lint the changed packages;
   - `make precheck`, which includes the drift check;
   - `TENDB_LIVE_BROWSER=1` `browser.live.test.ts` on the Mac. CI never runs it.
5. **Run one real task before review.** Open the dev app on this worktree (the `10db-dev-window` skill). On 10db's own
   project, run a small Your-folder task end to end:
   - Its lane reports a two-step story through `report_pages` on a page-area route. 10db's own UI reads the daemon
     read-only, so use read-only steps, such as Settings: fill "Search settings" with "theme", then press Enter.
   - Check the rehearsal's answer.
   - Let the task finish, and take the GIF from its `task_picture_composites` row.
   - Check that the GIF's first frame is "Result" and that it loops.
6. Open a draft pull request:
   - Title: `feat: a lane's story is rehearsed and its replay is posted as a step GIF`.
   - Body: the index's brief, with the GIF from step 5 attached. Attach it as a `?raw=true` link to a file on a side
     branch, as the pass pictures section links its pictures, or as a GitHub upload.
   - Watch CI until it is green.

## Interfaces

None.

## States handled

None.

## Tests

None added.
