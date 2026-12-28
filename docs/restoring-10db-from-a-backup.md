# Restoring 10db from a backup

**Brief.** With Settings › Backups set to a Google Drive folder, 10db copies its nightly database backup and
your notes into `<My Drive>/10db Backup` each night. If this Mac is lost, a new Mac gets back your tasks,
goals, history, Knowledge and settings from that copy, plus your notes. Your repositories come back from
their remotes. Sign-ins don't come back: the copy holds no accounts, tokens or Keychain items, so you sign in
again on the new Mac. Review links and paired devices are made again too. Nothing here needs 10db's help:
it is copying files and signing in.

If the old Mac still runs, move with an export instead: it is current, and 10db does the restore itself.

## Move with an export

1. **On the old Mac,** open Settings › Backups, choose Export Data and pick a folder. 10db keeps running while it
   writes one `10db-export-<date>.sqlite` file there. Then quit 10db on the old Mac, or both will work the same
   tasks.
2. **Carry the file to the new Mac,** install 10db and open it. On the Welcome step choose Restore From Export
   and pick the file. On a Mac whose 10db already has projects, use Settings › Backups; it asks before it replaces
   them and keeps a copy of what was there in `~/Library/Application Support/10db/backups`.
3. **Clone your repositories.** A project whose repository is not at its old path says so on its Board: choose
   where it is now. Its tasks wait until you do. Commits you never pushed, and uncommitted changes, stay on the
   old Mac.
4. **Sign in again,** as in steps 7 and 8 of [Restore on a new Mac](#restore-on-a-new-mac).
5. **Pick your Google Drive folder again** in Settings › Backups. An export brings no backup folder, even on the
   same Mac, so nothing is copied off the new Mac until you pick one.

The export lists what it leaves out beside the button. It does not carry your notes: copy `~/Agents/notes`
yourself.

## An interrupted restore

10db normally finishes the same restore at the next start. If another program has the database open,
close that program and try again. Keep `restore.pending.sqlite` and `restore.progress.json` in place.

If 10db names a file in `backups` with **no matching database**, an earlier restore may have moved
the log before it moved the database. That log can hold committed rows. Quit 10db from the menu bar
before working with these files.

1. Make a private local copy of `~/Library/Application Support/10db/10db.sqlite`, every file beside it
   with the same name and a suffix, the pending restore, any progress record and the entire `backups`
   folder. Check that the copies match. Keep this set untouched.
2. If you know which log belongs to this database, make a second working copy in an empty folder.
   Put copies of the matching database and log together as `10db.sqlite` and `10db.sqlite-wal` or
   `10db.sqlite-journal`. Open only that working copy. Check SQLite integrity and verify the latest
   expected tasks and history. Neither timestamps nor a passing integrity check establish a match.
3. To continue the export restore you already confirmed, keep the preserved set and any verified
   working copy. Move the loose files with the named backup stem into a separate private folder
   outside `backups` while 10db is closed. Start 10db again. This installs the pending export.
   Its automatic rollback copy can lack rows that were in the detached log.

If a progress record is invalid, a file is missing or two files claim the same place, keep the
preserved set and resolve the missing or conflicting files from a known copy before restarting.
Never invent a progress record, discard a log or combine files by guessing.

## What the copy holds

- `10db Backup/database/10db-offsite-<date>.sqlite`: the newest few nightly database backups. Before each
  one leaves the Mac, 10db removes review-link addresses and keys, the review builds' sign-in cookies, what
  makes a paired phone yours, `env` values in harness settings, what a sign-in printed, the keys in a project's
  hooks and the config a card spells out, then rewrites the file so the removed values don't survive in it.
- `10db Backup/notes/`: a copy of `~/Agents/notes`. A file you delete from your notes stays in the copy,
  so a deletion on the old Mac never deletes the backup. Links inside the notes folder are left out.

What the copy never holds: accounts and their keys or plan sign-ins, gh's and Slack's tokens, anything in the
Keychain, and your repositories.

## Restore on a new Mac

1. **Make the Drive folder available offline.** Install Google Drive for desktop and sign in to the same
   Google account. In Finder, right-click `My Drive/10db Backup` and choose Available Offline, then wait for
   it to download.
2. **Install 10db, open it once, then quit it.** This makes `~/Library/Application Support/10db`. Quit from
   the menu bar so the daemon stops too.
3. **Put the database back.** Copy the newest `10db Backup/database/10db-offsite-*.sqlite` to
   `~/Library/Application Support/10db/10db.sqlite`, replacing the one there. Delete `10db.sqlite-wal` and
   `10db.sqlite-shm` beside it if they exist; they belong to the empty database you replaced.
4. **Put your notes back.** Copy `10db Backup/notes` to `~/Agents/notes`.
5. **Clone your repositories to the same paths** they had on the old Mac, so each project finds its
   checkout. A project whose path differs says so on its Board, where you choose the new folder.
6. **Start 10db.** It opens on your projects, tasks and history.
7. **Sign in again.** In Settings › Accounts, sign in to each plan and type each key again. Sign in to `gh`
   and reconnect Slack in Settings › Integrations.
8. **Pair your devices again** from Settings › Devices, and make new review links where you need them: the
   old ones were removed from the copy.
9. **Check the copy is on.** The restored database keeps the old Mac's choice in Settings › Backups. If it
   reads "(not found)", pick the Google Drive folder again, so the new Mac's nightly backup goes there too.
