# The nightly backup is copied to a Google Drive folder the builder picks

- **Date:** 2026-11-29

## Decision

- After the nightly local backup, the daemon copies that backup and `~/Agents/notes` into
  `<folder>/10db Backup`, where `<folder>` is the folder chosen in Settings › Backups
  (`app_settings` key `backups.offsite_folder`). It keeps the newest 3 database copies there
  (`DEFAULTS.offsiteBackupsKept`). Copying is off until the builder picks a folder.
- The only folders accepted are the `My Drive` folders found under
  `~/Library/CloudStorage/GoogleDrive-*/`, compared by realpath. `PUT /settings/offsite-backup` refuses any
  other path, a folder inside or around the data directory or the notes folder, and a folder 10db can't
  write in.
- 10db writes into the folder Google Drive for desktop syncs. It never calls the Drive API and holds no Google
  token.
- The database copy leaves without its secrets. `copyWithoutSecrets` (`packages/db`) works on a scratch copy
  of the local backup, never the live database. It clears `review_links.url` and `review_generations.cookies`
  and deletes `push_subscriptions`, then writes the copy with `VACUUM INTO`, so the cleared values don't
  survive in free pages. Accounts, tokens and the Keychain are never read for the copy.
- Notes are copied over the top of the earlier copy. A deletion is never mirrored, and a symlink inside the
  notes folder is skipped.
- A failed copy is recorded as `backups.offsite_last` with `ok: false` and its message, and Settings shows it.
  The local nightly backup is written first and is never undone by a failed copy.

## Why

- Hard limits: data leaves the Mac only to the folder the builder picked, and only one that 10db offered
  them, so an agent driving the API can't point the copy somewhere else. That is the builder's own choice
  under the limit on sending data out.
- The Drive API with OAuth was turned down because 10db would then store a Google token, which is one more
  secret to keep and to keep out of the copy. The folder Google Drive syncs needs nothing from 10db but file
  writes.
- Mirroring deletions was turned down: a file deleted by mistake, or by a broken disk, would then be deleted
  from the backup too.
- Clearing the columns alone isn't enough, because SQLite keeps deleted values in free pages until the file is
  rewritten. `VACUUM INTO` writes a fresh file with only the live rows.
- A new column that holds a secret has to be added to `copyWithoutSecrets` by hand. A schema check that fails
  on an unhandled secret-named column is left as a follow-up.
