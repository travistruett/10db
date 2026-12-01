# Task 10: merge `main`, regenerate the baseline, notes, pull request

**Size:** Core (migrations).

## Steps

1. Wait until task 1's pull request (`fix/pictures-live-noise`) has merged and no other open pull request adds
   migrations (`gh pr list` and their diffs under `packages/db/drizzle/`). Merge `origin/main` into
   `feat/pictures-steps`.
2. Regenerate the migration baseline as `packages/db/AGENTS.md` says (before `v0.1.0`: regenerated, not extended),
   never editing `packages/db/drizzle/` by hand. It holds task 1's `task_screens.live_boxes`, and this branch's
   `task_page_reports` (`story`, `story_at`, `rehearsal`) and `task_picture_composites` (`before_id` nullable,
   `format`). Regenerate `packages/contracts/generated/` if it drifted.
3. Read the pictures, mcp and daemon notes once against the code; fix what the cards' edits left stale. Check every
   decision the notes cite exists (a repo test checks it).
4. `pnpm exec vitest related` over the changed files, typecheck and lint the changed packages, then `make precheck`.
   Run `TENDB_LIVE_BROWSER=1` `browser.live.test.ts` on the Mac (CI never runs it).
5. Open a draft pull request, title `feat: a lane's story is rehearsed and its replay is posted as a step GIF`, the
   index's brief as its body. Watch CI until green.

## Interfaces

None.

## States handled

None.

## Tests

None added.
