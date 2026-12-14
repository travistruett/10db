# An export carries the database and none of what is only true on one Mac

- **Date:** 2026-12-14

## Decision

Export Data writes one SQLite file, `10db-export-<stamp>.sqlite`, while 10db runs. It is an online copy of the
database with two things taken out:

- the secrets `copyWithoutSecrets` removes from the nightly off-Mac copy, and
- what is only true on this Mac: the checkout pins, every provider conversation id, and any next step that would
  resume a conversation or check work left on disk, which becomes "continue from the handoff". The copy is marked
  as a clean shutdown, so restoring it charges no run a recovery attempt.

It carries no file outside the database, and the app and `10db-task export` list what that leaves out
(`EXPORT_LEAVES_OUT`).

Restore From Export checks and migrates a staged copy, points account folders and batch worktrees at this Mac, and
leaves it as `restore.pending.sqlite`. The next start swaps it in before the database is opened, keeping the one it
replaces as `backups/10db-pre-restore-<stamp>.sqlite`, which nothing prunes. Replacing a database that has projects
takes the builder's yes. Under the app, 10db restarts itself; elsewhere it says it has to be restarted.

Work whose repository or worktree is not on this Mac yet waits. It is not failed, and its folder is not read. A
project can be pointed at another folder only while nothing is at its old path. A batch's worktree is then made
again from its branch, from what was pushed of it, or from the base, with a notice saying which.

An agent's skill may export. Restoring and repointing are the builder's alone. Every account kind behaves the same:
each signs in, or has its key typed, again.

## Why

The builder's need is to move tasks, boards and history to a new Mac. The database is what only 10db has; the
repositories come back from their remotes, and sign-ins and Keychain items must not leave the Mac in a file the
builder may put anywhere. A restored pin names git folders by inode and would report every repository as replaced.
A restored conversation id names a transcript that did not come along.

Carrying attached files, pictures and icons was left to a later task, so the export stays one file that SQLite
itself keeps consistent. A terminal restore command and replacing the database while the daemon has it open were
turned down: the first is not how the builder uses 10db, and the second means every holder of the connection has to
notice.
