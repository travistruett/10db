# A path written after a run's last session ended is not the run's, and costs it no attempt

- **Date:** 2026-12-03
- **Amends:** `2026-11-20-a-session-leaves-another-writers-edits-uncommitted.md` (a path written after the session ended needs no `leaveUncommitted`)

## Decision

When a write step's check in the builder's own folder finds uncommitted paths in the run's claims,
`verify` splits them by modification time against the `ended_at` of the run's last session
(`splitWrittenAfter`, lstat only). A path modified after that moment cannot be the session's, so it
is another writer's: 10db records it in the task's `task_start_dirt` as the file stands now
(`setAsideTaskPaths`, an entry with a fingerprint and no `leftBy`), posts one Activity notice
(`written-after-session:<workstream>`) naming each path with its write time, the session's end and
the project's other unfinished runs, and does not count it. A write to the same path later changes
its fingerprint, so it is judged again and set aside again. When nothing else is left the step goes
on to its check; a path the session did leave, or one with no readable time, is sent back as before.

A run with no ended session, and any run outside the project's own folder, keep the old reading.
The claim-yield and mid-session reads of `claimedChanges` are not changed: they keep claims over dirt
they can't place, which is safe.

## Why

Ampsio's folder was shared by lanes, the builder's dev stack and 10db's own git work. Two of its
tasks failed `retry_limit` on 2026-12-03 although every commit had succeeded: files other writers
changed in the run's claims after its session ended were charged to the run, and a round is free only
when a session of the run called `report_deviation` with `leaveUncommitted`, which a session that
has ended cannot do. A shell write is not in any edit log, so who wrote a file can't be read from
10db's own records; the time a session ended is, and no session writes after it.

## Limits

- A foreign write made while the session still ran has a time before its end and is still charged,
  unless the session names it.
- A deletion has no time and is charged as before.
- `parkLane` commits every changed path whose claim the run holds, so a path set aside can ride onto
  a parked lane. Skipping set-aside paths there is a follow-up.
- Only the modification time is read: the change time moves with extended attributes the system writes.
