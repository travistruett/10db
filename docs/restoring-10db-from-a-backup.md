# Restoring 10db from a backup

**Brief.** With Settings › Backups set to a Google Drive folder, 10db copies its nightly database backup and
your notes into `<My Drive>/10db Backup` each night. If this Mac is lost, a new Mac gets back your tasks,
goals, history, Knowledge and settings from that copy, plus your notes. Your repositories come back from
their remotes. Sign-ins don't come back: the copy holds no accounts, tokens or Keychain items, so you sign in
again on the new Mac. Review links and paired devices are made again too. Nothing here needs 10db's help:
it is copying files and signing in.

## What the copy holds

- `10db Backup/database/10db-offsite-<date>.sqlite`: the newest few nightly database backups. Before each
  one leaves the Mac, 10db removes review-link addresses, the review builds' sign-in cookies and the phone
  push subscriptions, then rewrites the file so the removed values don't survive in it.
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
   checkout. A project whose path differs shows as missing until you clone it there.
6. **Start 10db.** It opens on your projects, tasks and history.
7. **Sign in again.** In Settings › Accounts, sign in to each plan and type each key again. Sign in to `gh`
   and reconnect Slack in Settings › Integrations.
8. **Pair your devices again** from Settings › Devices, and make new review links where you need them: the
   old ones were removed from the copy.
9. **Check the copy is on.** The restored database keeps the old Mac's choice in Settings › Backups. If it
   reads "(not found)", pick the Google Drive folder again, so the new Mac's nightly backup goes there too.
