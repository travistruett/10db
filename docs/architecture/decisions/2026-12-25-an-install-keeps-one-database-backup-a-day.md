# An install keeps one database backup a day for a week, and the newest 3

- **Date:** 2026-12-25
- **Amends:** `decisions/2026-10-29-previous-app-zipped-outside-applications.md`, for which database backups stay

## Decision

After it installs, `install-app.sh` deletes the `10db-backup-<UTC stamp>` folders it made, except:

- the newest 3;
- the newest one of each UTC day, when that one is less than 7 days older than this install;
- the backup this install made, whatever its place in the order.

That is at most 10 folders, unless some carry a stamp later than this install's (a clock that moved back). Backups
named by hand are never deleted and don't count. When the 7-day cutoff can't be worked out, the newest 3 stay and
the rest go.

## Why

10db can update itself up to 20 times a day, and each backup is a full copy of the database. The rule before
this kept the newest 3 and every one from the last 7 days, which on 2026-12-25 was 70 folders and 45 GB. A day's
newest copy is enough to go back to that day, and the newest 3 cover an update that went wrong today.
`make rollback-app` needs only the backup made with the one app zip that is kept, which is the last install's own.
10db's nightly and pre-migration copies in `10db/backups` have their own limits.

A plain count, such as the newest 10, was turned down: on a busy day all of them would be from that afternoon.
The day is the one in the folder's name, so the rule needs no time zone and gives the same answer wherever it runs.
