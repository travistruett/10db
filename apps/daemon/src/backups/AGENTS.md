# backups

- The copy before migrations (`backupBeforeMigrating`) keeps the newest 5 `10db-pre-migrate-*.sqlite` files
  (`DEFAULTS.preMigrateBackupsKept`), pruning before and after the copy and never the new one. The nightly copy keeps 7.
- A copy is written to `10db-<label>.partial` and renamed once SQLite's backup resolves, so a killed copy leaves only
  a `.partial` (removed before the next copy), never a half-written `.sqlite` that counts as a restore point.
- The off-Mac copy (`offsite.ts`) runs in the nightly job after the local copy and its cleanup, and never throws, so
  a Drive that is offline or full loses only its own copy. It goes to `<folder>/10db Backup` in the Google Drive
  folder the builder picked (`backups.offsite_folder`; `setFolder` takes only a `My Drive` folder that
  `findGoogleDriveFolders` finds): `database/10db-offsite-<stamp>.sqlite` from `copyWithoutSecrets`, newest 3 kept,
  and `notes/`, `~/Agents/notes` copied over the top with symlinks skipped and deletions never mirrored. A missing
  folder is a failed copy, never made. The result is `backups.offsite_last`, shown in Settings › Backups.
  `copyWithoutSecrets` is synchronous, so a large database holds the daemon's thread for its VACUUM. A refused
  folder is `OffsiteFolderRefused`, an invalid `DomainError`, so `PUT /settings/offsite-backup` answers 400 with
  its message. Why: `docs/architecture/decisions/2026-11-29-the-nightly-backup-is-copied-to-a-folder-the-builder-picks.md`;
  restoring from the copy: `docs/restoring-10db-from-a-backup.md`.
- An export and Restore From Export carry the database alone
  (`docs/architecture/decisions/2026-12-14-an-export-carries-the-database-and-no-machine-state.md`). A new column or
  app setting that names a path, an inode, a process or a provider conversation on this Mac is stripped in
  `export.ts` or rewritten in `restore.ts`. `10db-pre-restore-*` copies are the only record of what a restore
  replaced, so nothing prunes that label.
- A pending restore records its one rollback basename and original SQLite suffixes durably in
  `restore.progress.json` before moving any file. A restart resumes that exact move set; source and destination
  must be exclusive for every recorded suffix. A busy checkpoint stops immediately without writing over
  any file still owned by the reader. Preserve damaged originals, including side files SQLite might
  discard on close. Own the checkpoint client directly so opening it never switches journal mode.
  Never infer a destination for a split restore that predates this progress record. A loose WAL or
  rollback journal can contain rows missing from the main file. A valid integrity check alone cannot
  prove which database it belongs to. See [An interrupted restore](../../../../docs/restoring-10db-from-a-backup.md#an-interrupted-restore).
- The off-Mac folder, last result, failure count and failing-copy card are cleared in both `export.ts` and
  `restore.ts`, because an export from an earlier build still carries them. The nightly off-Mac copy keeps them
  (`docs/architecture/decisions/2026-12-14-a-moved-database-brings-no-off-mac-backup-folder.md`).
- The nightly run, after the copy and the old-copy cleanup, prunes session events (`session.context` and
  `session.activity` of tasks done or cancelled more than 14 days ago) in batches, so a failed copy deletes nothing.
  A copy keeps the freed pages (SQLite's backup copies every page), so the copies stop growing but do not shrink.
- The nightly run also removes the Icebox tasks 10db filed that nobody touched (`retireUntouchedFiled`, `inbox/`),
  after the copy, so the night's backup always holds what it removes.
- It also starts the friction log's batch review (`reviewFriction`, `friction/`) and does not wait for it: that
  asks each project's account a question, and a slow one must not hold the off-Mac copy.
