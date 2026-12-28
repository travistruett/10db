# packages/db

Drizzle schema, migrations and repositories (`src/store/`) over SQLite in WAL mode.

- `src/schema.ts` is the schema. Never edit a generated migration by hand.
- **Migrations are forward-only.** After changing the schema, run
  `pnpm --filter @10db/db generate` and commit the new file under `drizzle/`; never delete or
  regenerate a migration. A `--custom` migration is authored by hand once and its SQL never changes.
  `migrateDatabase` refuses a database migrated by a newer build (`NewerSchemaError`), and one whose
  applied migrations differ from the shipped ones (`StaleSchemaBaselineError`); the daemon exits with
  code 3 and never wipes it. A migration that drops a NOT NULL is a table rebuild (drizzle-kit writes it); `migrateDatabase` switches `foreign_keys` off around the migrations, because the pragma is a no-op inside their transaction and the rebuild's `DROP TABLE` would otherwise fail on rows that reference the table. It then runs `foreign_key_check` and throws `MigrationIntegrityError` on any dangling reference, since enforcement was off. Migration 0007 rebuilds `projects` (`gate_command` nullable) and `evidence` (`command` and `exit_code` nullable, for builder evidence).
- **Only recent snapshots are kept.** `drizzle-kit generate` compares the schema with the newest
  `drizzle/meta/*_snapshot.json`, and a branch being caught up reads those of its own migrations and the one before
  them (`delivery/migration-carry.ts`, which goes by the SQL alone where one is gone). Older ones have no reader and may be deleted, keeping the newest dozen; the `.sql` files and the journal never are.
- **A column a rebuild needs comes in an earlier migration.** drizzle-kit's rebuild copies every
  new column from the old table with `INSERT … SELECT`, so it fails on a column added in the same
  step: add the column by `ALTER TABLE` in one generated migration, then rebuild in the next (as
  migrations 0027 and 0028 do).
- **What each store and migration holds** is catalogued by feature in
  `docs/architecture/db-storage.md`. Read the entries for the stores you touch, and add or extend
  one when a migration adds or changes a store.
- Every row has a prefixed UUIDv7 ID (`tsk_<uuidv7>`, sortable by creation) plus `created_at` and
  `updated_at` as ISO text.
  Settings-style tables keyed by a natural key are the first exception; append-only record tables
  (`events`, `tool_ops`, `evidence`, `base_gate_verdicts`, `handoffs`, `sources`, and `handoff_crossings`, keyed by
  `(workstream_id, line)`; `created_at` only, none for `events`),
  immutable once written, are the second. `events` is the one that is pruned: the nightly run deletes a finished
  task's `session.context` and `session.activity` rows after 14 days (`deleteSessionEventsEndedBefore`,
  `docs/architecture/decisions/2026-11-27-finished-sessions-lose-their-context-and-activity-events-after-14-days.md`). Join tables keyed by their two foreign keys (`task_deps`)
  have no ID or timestamps.
  `base_gate_verdicts` is pruned too: `recordBaseGateVerdict` keeps the newest 200 per project and gate command
  by the commit's date (`committed_at`), never by when the row was written. `gate_failure_runs` is one mutable row
  per run, keyed by `workstream_id`.
- Every state change writes its row and appends its event in one transaction. `composeKnowledgeText` is an exception: it composes stored Knowledge text at daemon start and appends no event (see Knowledge repositories in `docs/architecture/db-storage.md`).
- Full-text search lives in one module so the storage engine can change later.
- Tests use a real database file in a temp directory, never `:memory:`, so WAL and file paths are
  exercised. `createTestStore` copies a migrated template instead of migrating each store: about 2 ms
  against 27. The template sits in `10db-test-db-templates` under the temp directory, named by a hash
  of the shipped migrations and of `openDatabase` and `migrateDatabase`. It is used only from a real
  directory this user owns that nobody else can write, and each copy is checked for the shipped
  migrations; a damaged template is rebuilt in place, and an unsafe directory or a failed build means each store
  migrates its own. A test of migrating itself opens and migrates its own database, as
  `database.test.ts` does.
- The daemon bundle ships its own copy of `drizzle/`; pass its path to `migrateDatabase`.
- Repositories are synchronous functions over `DbReader` (reads) or `WriteContext` (writes); never open a second connection.
- `board_columns` holds the builder's human columns; `tasks.board_column_id` set means parked (never started: `insertWorkstream` refuses it), null means planned. `moveTask` refuses to park a task that a started dependent waits on.
- `cancelTask` removes a task that never started (status `cancelled`, row kept, decision `2026-10-28-remove-unstarted-task.md`); `listTasks` leaves cancelled and setup tasks out, so a reader of the project's tasks never sees one. `listTasks` reads in a fixed number of queries however many tasks the project has (the dependency edges, every task's latest run with its batch and local copy, and the passes are each read once for the whole project, `projectTaskFacts`), where `getTask` reads one task with its own few; the two build the same DTO from `toTaskDto`, and `list-tasks.test.ts` holds them equal. `listOpenTasks` is the same list without the finished tasks, for a reader that polls (the scheduler's pull): it reads a dependency whatever its status. `readTaskWindow` shares those facts between Board ranking and selective DTO hydration; a caller that needs inherited links still hydrates the full chain. A task whose only run is `HELD` is removed too, and `cancelTask` cancels that run in the same write.
- A shipped CI repair reads `ci_stopped` from its root batch only when both rows belong to the same project and record the same pull request URL. Single, ordered-id and project-list task reads all use that bounded join, so lifting the root stop returns every repair task to In Review without rewriting the repair.
- `listWorkstreams` reads in a fixed number of queries however many runs there are (the rows with their task titles, the session counts, the revert evidence and the cards out with people are each read once for the list, `readWorkstreams`), and `getWorkstream` is the same reader for one id, so the two cannot drift; `list-workstreams.test.ts` holds them equal. The batched reads take the list's filter as a subquery, never a bound list of ids, so no list meets SQLite's variable limit.
- Every list of inbox cards (`listInbox` and the other readers in `store/inbox.ts`, the Open and the other pages) builds its DTOs with `toInboxItemDtos`, which reads all the cards' sends and their people at once (`sendsForCards`, in chunks of 500 ids); `toInboxItemDto` for one card is the same read for one id (`sendForCard`). A new list must not call `toInboxItemDto` per row: that was one read per card. `inbox-list.test.ts` holds the count fixed.
- `queryCount` (`src/query-count.ts`, set up once by `openDatabase`) is the number of statements this process has run, on any connection, counted by wrapping better-sqlite3's statement methods. The daemon reads it before and after a unit of work (`apps/daemon/src/slow-work`); a test reads it to hold a read's statement count.
- `retireTaskUnconditionally` retires a task and never refuses, for an Abandon, which must finish: status `cancelled`, parked column cleared, Shape questions detached as every retire does, and its `task_deps` edges deleted both ways. An Abandon calls it for each task the pass made (`tasks.made_by_pass_id`, read by `madeByPass`). `removeTaskFromBoard` (the Board's Remove, the builder's `remove_task` and a removal Plan converts) is `cancelTask` that also takes a task with nothing left in it (every run `CANCELLED`, no pass, no saved work), keeping every other refusal: a task not open, an open dependent, a batch being cut.
- `closeTask` and `removeTaskFromBoard` answer `{ task, released }` and take `{ releaseDependents: true }` (`decisions/2026-12-03-closing-a-failed-task-can-release-its-dependents.md`): instead of refusing while open tasks wait on the task, they delete its `task_deps` edges both ways, emit `TaskChanged` for each task that waited, and name each in `released` as `{ id, title }`. A task already cancelled with the option has its leftover edges released, so a half-done close can be repaired. The daemon withdraws the released tasks' wait cards in the same write.
- `pageActivity` (`src/store/activity.ts`, `decisions/2026-11-17-every-card-has-a-tier.md`) reads `notice.posted`
  rows of `events` newest first by keyset on `seq`, in chunks, and `groupNotices` folds repeats. What an agent did
  carries a decision with no rule, so a read about 10db's own decisions asks for `$.decision.rule`. A task's notice is
  read by `events_entity_idx`; a project's adds its tasks' through `tasks.project_id`. `hasNoticeKey` reads one
  project's notices for a key. The all-projects page and `ruleStats` (`store/rule-record.ts`) walk the partial
  index `events_notice_idx` (`events(type, seq) WHERE type = 'notice.posted'`, migration 0127,
  `decisions/2026-11-28-activity-and-rule-stats-read-notices-through-a-partial-index.md`), and only through the
  literal term `isPostedNotice`. Every read by entity (a task's or project's page, `noticesByKey`,
  `hasNoticeKey`) states the type as `isPostedNoticeByEntity`, a cast SQLite can't match to the index's WHERE, and
  stays on `events_entity_idx`. A bare bound `eq(events.type, 'notice.posted')` is matched to the partial index once
  bound, and then a read of several ids or a quiet project's page walks every notice in the log instead.
  Medians of 20 on 250,000 synthetic events with 888 notices, before and after, in ms: first page 3.06 and 0.63,
  `ruleStats` 20.6 and 0.91; with 10,497 notices `ruleStats` is 24.6 and 15.3, since it reads every notice, not
  only the window's.
- `passingGateDurations` (`src/store/gate-history.ts`) reads a project's recent passing gate runs newest first,
  and `timedOutGateDeadline` the first timeout since the last pass, both through the partial index `events_gate_finished_idx` (`events(seq) WHERE type = 'gate.finished'`, migration 0156,
  `decisions/2026-12-03-a-gates-timeout-history-reads-through-a-partial-index.md`), and only through the literal
  term `isFinishedGate`. It is partial for the same reason as `events_notice_idx`: no ANALYZE runs, so a full
  index on `type` could draw by-entity readers off `events_entity_idx`.
- `listRunningSecondOpinionItems` (`src/store/conversation-items.ts`), the daemon's boot recovery, reads the
  second opinions still Running through the partial index `conversation_items_second_opinion_idx`
  (`conversation_items(created_at, seq) WHERE kind = 'second_opinion'`, migration 0178), and only through the
  literal term `isSecondOpinionItem`; the Running state is a `json_extract` over those rows, so the read grows with
  second opinions, not with every item. A read of one conversation's items by a bound kind (`listItemsOfKind`)
  stays on `conversation_items_seq_unique` (checked with EXPLAIN QUERY PLAN).
- A project patch with `areaSplits` (`store/projects.ts`) splits an area in the same write as the new area list:
  it is refused while a claim names the split area, and every open task that names it names each of its parts
  instead, written to `tasks.areas` directly (not through `patchTask`, whose guards would refuse a superset that
  loses no file). A project's `isolate` that names the split area gains its parts.
- `copyWithoutSecrets` (`store/offsite-copy.ts`) writes the copy of a backup that leaves the Mac: on a scratch copy it
  clears every review link's address and hash, every device's hash (each hash becomes a random one, so its column stays
  valid and opens nothing), `push_subscriptions`, harness `env` blocks, command output, hook keys and the config on a
  card, then `VACUUM INTO` writes the copy fresh so no cleared value survives in a free page. A column or setting that
  stores a secret in the clear is added to its scrub in the same change, or it reaches the builder's Drive and any
  agent that exports; the rest is in the Keychain. `offsite-copy.test.ts` searches the copy's bytes, and the daemon's
  `agent-secrets-api.test.ts` walks an export for every seeded secret.
- A batch's copy id is `batchCopyId` (`store/batch-copy.ts`: a pass's, else the local copy journal's, else the pull-request copy row's), and `batchInCopy` is the one test of copy scope for the judge's precedents (`listDoubtSkips`, `listUnclearLimitCalls`, the daemon's skipped card); never test `local_copies` alone.
- Separate copies (`schema.ts` `local_copies`, `store/local-copies.ts`): a batch is a local copy exactly when it has a journal row (`isLocalCopy`), written in the cut's transaction with the pinned teardown command. `copyIdOf` is the one place the id is derived and is stored, never recomputed. A copy's readable name (`copy_name` on `local_copies` and `passes`; `store/copy-names.ts`) is stored too, so a rename of the title or the project leaves it as it was: `insertLocalCopy` and `insertPass` take one no live copy of any project holds, `getCopyName` reads it by copy id (the one way to it; no DTO carries it), and `nameUnnamedCopies`, run at daemon start, names a live copy that has none. `unfinishedCopyOf` is every copy of the project in CUTTING, OPEN, SHIPPING or FAILED, one waiting its turn (journal step `queued`) included, and `copiesAtWorkOf` is what a project's Most Tasks at Once caps: its CUTTING or OPEN copies that are not queued (a landing or a failed copy holds no lane), which `queuedCopiesOf` (oldest first) waits for (`decisions/2026-12-02-a-commit-directly-project-runs-copies-up-to-its-task-cap.md`). A queued copy's CUTTING row has begun no cut, so `queuedCopyBatchIds` keeps it out of `countBatchesInFlight` and out of the Remove refusal for a batch being cut. `isLivePromoting` and a wait's `retryAt` keep a parked landing out of the in-flight count, and `patchProject` refuses a `delivery` change while a copy is unfinished. A new project defaults to copies wherever it can run them: `ProjectInput` fills a left-out `workspaceMode` and `localCopies` (copies for pull request delivery, or local delivery with a gate command, which turns `localCopies` on; the folder otherwise), insertProject writes all three columns, and `projects.workspace_mode`'s own default is `worktree` (`decisions/2026-12-03-unattended-work-runs-in-separate-copies-by-default.md`). A local project may default to copies (`workspaceMode: worktree`) only with `localCopies` on and a gate command: `patchProject` refuses a patch that names it otherwise, and returns a held default to `shared` in the write that removes either or changes delivery; `placementFor` follows the same test. `moveOpenTasks` (Move Open Tasks, `POST /projects/:projectId/placement`, `dryRun` answers `openTasksToMove`) moves each open task not already at the project's `workspaceMode` as a rule placement with no reason, in one write; a task placed by hand, running, holding saved work or a lane branch, in an unfinished batch, a page of an open pass, refused by `placementRefusal` or `copyRefusal`, or named by the daemon's `skip` (a pending join) stays with its reason, and a rule-placed copy stays when the default is the folder. `copyTeardownCommand` is optional, and a copy without one pins `''` (`decisions/2026-12-02-a-commit-directly-project-may-default-to-separate-copies.md`).
- Pictures: `task_screens` keeps `settled`, `settle_reason`, `page_time` and `motion_cells` (what readiness found when
  the shot was taken); `listTaskScreens` and `listGoalRouteScreens` leave out an unsettled before or after, and
  `listPairedScreenRows` returns every before and after row for the verdict. `task_picture_verdicts` (one row a
  task, `store/picture-verdicts.ts`) holds a task's per-route verdicts, keyed to its newest after and replaced by
  a later one; `projects.ready_selector` is the plain-CSS selector a picture waits for.
- A pass's copy (`passes.copy_*`, `app_*`, `teardown_*`, `land_*`; `store/passes.ts`): `copy_state` defaults to `gone` and `copy_id` is null, so a pass with no copy reads `gone`. `toPassDto` joins the batch for the copy's folder (`worktree_path`), so every pass reader goes through `selectPasses` or makes the same join (`store/queued-runs.ts`). `patchPassCopy` and `setPassLanding` emit nothing; the caller emits `pass.changed` in its own write.
- An onboarding repair's setup session is a task with `tasks.onboarding_project_id` set (`store/onboarding-task.ts`: `insertOnboardingTask`, `onboardingProjectOf`, `openOnboardingTasks`); `isSetupTask` is true for it and for an earlier release's copy-setup task, and `listTasks` leaves both out (`apps/daemon/src/onboarding/AGENTS.md`).
- An earlier release's copy setup tasks keep `tasks.copy_setup_pass_id` (`store/copy-setup-task.ts`: `copySetupPassOf`, `openCopySetupTasks`). None is made any more; `listTasks` still leaves them out, and a restart that finds a copy at `setting_up` ends the open ones (`apps/daemon/src/delivery/drop-copy-setup.ts`).
- `workstreams.loop` is stamped once by `insertWorkstream` from `projectLoop`; nothing else writes it, so a run keeps how it finishes when the loop is turned off. `followUpChainOf` (`store/follow-up-chain.ts`) is the one walk of a task's follow-up chain; a reader that needs the chain calls it rather than walking `follow_up_of_task_id` or `skip_follow_ups` itself. The QA checklist and unproven follow-up stores emit nothing (`docs/architecture/db-storage.md`, Finishing with no human gate). A task filed from an acceptance check (a Send Back, a sweep or Spend More fix) is linked to its source in `acceptance_follow_ups`, written by `insertAcceptanceFollowUp` in the write that files it; `isAcceptanceFollowUpOf` reads the row, never the task's wording. `fixRoundOf` counts `unproven_follow_ups` along the whole follow-up chain. `workstreamDoneAt` is when a run first became Done (its first state change event), the landing time the loop reads.
- `ClaimKind.Folder` (`FOLDER_CLAIM` in `store/claims.ts`) is the project-wide turn in Your Folder: scoped to the
  project, owning no path, so code that indexes claims by area or hazard skips it (`checkClaimedNames`).
- `handoffs.cause` is a `HandoffCause` (`packages/contracts/src/handoff.ts`) on every row written since it became required; older rows keep null. The daemon's live session answers it when `write_handoff` runs (`handoffCause()` in `runner.ts`): `context`, `band`, `account`, `park`, `conflict`, `compaction`, else `unasked`. There is no `restart` cause: a restart writes no handoff row, and a give-way (`YIELD_STOP`) restart that does record one is `unasked`. `sessions.reorient_calls` and `reorient_ms` are a continuation's calls (Codex: tool calls the runner counted, not turns) and milliseconds (from the session state being built) to its first edit, commit or `complete_step`.
- `projects.harnesses` (JSON, default `{}`) holds a project's harness per account. `insertProject` and `patchProject` write an entry only for a `harness` or `fallbackHarness` that comes with its account id, check each pair with `harnessRule` inside the write transaction, and refuse a patch whose `expectedAccountId` or `expectedFallbackAccountId` differs from the row (`ConflictError`). A migration test pins the migration it tests by tag (`migrationsBefore`), never as "all but the last".
