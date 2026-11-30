# Task 13: docs sweep and the migration, generated after the final merge of `main`

Read the index's Brief and Global Constraints first. Size: Small. Last code task, once tasks 2-12 have merged
into the integration branch.

**What to do.**

1. Merge `origin/main` into the integration branch.
2. Delete only this branch's provisional migrations (their SQL files, journal entries and snapshots under
   `packages/db/drizzle/`; never one of `main`'s), then `pnpm --filter @10db/db generate` once, so the one forward
   migration this pull request carries follows `main`'s last. Check it applies to a database made by `main` that
   holds pass rows (open, closed, settled), and that the drift check passes (`make precheck`). A dev data
   directory that applied the provisional migrations can't take the final one: recreate it.
3. Sweep the docs the code changed: every `AGENTS.md` under `apps/daemon/src/{pass,preview,pictures,delivery,
   watcher,folder-hold,placement,sandbox,copy-setup}` and `apps/desktop/src/views/workbench` says what is built
   now; the Workbench spec gets one "Amended 2026-11-29" paragraph under its status pointing at this spec, as its
   2026-11-19 amendment does; `docs/architecture/` pages that describe the pass in Your folder are corrected.
4. `make precheck`; push the integration branch; mark the pull request ready only after task 14.

**Tests:** none.

**Done when** CI is green on the integration branch with the regenerated migration.
