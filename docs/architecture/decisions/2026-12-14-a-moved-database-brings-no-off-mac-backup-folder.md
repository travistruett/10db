# A moved database brings no off-Mac backup folder

- **Date:** 2026-12-14
- **Amends:** `2026-12-14-an-export-carries-the-database-and-no-machine-state.md`

## Decision

Export Data also takes out of its copy the chosen Google Drive backup folder, the last copy's result and the failure
count (`backups.offsite_folder`, `backups.offsite_last`, `backups.offsite_failures`), and resolves an open card that
says the copy keeps failing. Restore From Export does the same to its staged copy, so a file that still carries them
brings none of them. Nothing is copied off the Mac until the builder picks a folder in Settings › Backups.

It applies on the same Mac too, when the same folder exists, and when the data being replaced had its own choice,
which stays only in the `10db-pre-restore-*` copy. The source's own database, its nightly backups and the copy in its
Drive folder are unchanged, and that copy keeps the folder choice. Every account kind behaves the same.

## Why

A folder chosen on one Mac is not a choice made on another. A path that happens to exist there would receive the
next nightly copy without anyone asking for it, and the old result and count describe copies this database did not
make. A restore replaces all of the data, so keeping the replaced database's choice would carry a setting over from
data the builder agreed to replace; asking once more is a single step.
