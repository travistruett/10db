# A Commit Directly project runs separate copies up to its Most Tasks at Once

- **Date:** 2026-12-02
- **Supersedes:** the one-copy-at-a-time part of `decisions/2026-11-24-a-commit-directly-project-may-use-separate-copies.md`
- **Amends:** `decisions/2026-11-25-a-copy-task-waits-for-the-copy-in-progress.md`

## Decision

A project's copies being cut or worked on (`copiesAtWorkOf`: CUTTING or OPEN with a journal step that is not
`queued`) are capped by its Most Tasks at Once (`maxLanes`), not by one. A copy start is cut at once while that
count is below the cap and no copy waits ahead of it; otherwise it waits with step `queued`. `advanceCopyQueue`
cuts the oldest waiting copies while there is room, and it runs on batch and run events, when a project changes
(Most Tasks at Once raised), at startup, and from the scheduler's tick whenever admission is not held and a copy
waits, so a load, disk, drain or memory hold that clears leaves no copy uncut. While admission is held, no copy is
cut and a new one waits. SHIPPING and FAILED copies hold no lane and are not counted; a Retry reopens a failed copy
past the cap and the next cut waits for room. `prepareShared` refuses a folder start while any copy of the project
is live-promoting. The wait line reads "for one of N copies to finish its work, then its turn as the next copy".
Landings stay one at a time: the ship queue is per project, promotion takes the repo lock, and a moved base sends
the landing back to merge and gate.

## Why

Copies exist so tasks can run together; one at a time left lanes idle while the builder's queue waited. The
cap needs no new setting and no migration, and copies waiting on serial landings must not hold back cuts.
Provider parity: nothing here reads the account.
