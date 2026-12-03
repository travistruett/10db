# A path written after a run's session last wrote is not the run's, and costs it no attempt

- **Date:** 2026-12-03
- **Amends:** `2026-11-20-a-session-leaves-another-writers-edits-uncommitted.md` (a path written after the session's last write needs no `leaveUncommitted`)

## Decision

When a write step's check in the builder's own folder finds uncommitted paths in the run's claims,
`verify` splits them by modification time against the moment the run's last session last could
write a file (`splitWrittenAfter`, lstat only). That moment is the runner's `lastWrites` entry for the
session: its start, then the time of each report of a call that may write (`mayWriteFiles`: any call
but a denied one, a read, a search, a web fetch, or one of 10db's tools that writes nothing, such as
`commit` and `complete_step`), and of each change to the commands it left running. A finished call is
reported once it has run, on Claude and on Codex alike, so the moment follows the session's last write.
When this process did not see the session run (a restart), the session's `ended_at` stands in. A file
written after that moment, including one written between the session's last commit and its end, cannot
be the session's, so it is another writer's: 10db records it in the task's `task_start_dirt` as the
file stands now (`setAsideTaskPaths`, an entry with a fingerprint and no `leftBy`), posts one Activity
notice (`written-after-session:<workstream>`) naming each path with its write time, the cut-off, the
session's end and the project's other unfinished runs, and does not count it. A further write to the
same path changes its fingerprint, so it is judged again and set aside again. When nothing else is
left the step goes on to its check; a path the session did write, or one with no readable time, is
sent back as before.

The same split runs when the run launches again (`setAsideWritesBetweenSessions`), before 10db brings
in its base or puts back its saved work: a file another writer left between two sessions, while the
step check ran in the folder or the run waited, is set aside then, so the next session is charged for
it only if it writes it. This needs the runner's own view of the last session, so after a restart the
launch sets nothing aside.

A run with no ended session, and any run outside the project's own folder, keep the old reading.
The claim-yield and mid-session reads of `claimedChanges` are not changed: they keep claims over dirt
they can't place, which is safe. Every account kind reads the same: the cut-off comes from the
adapters' common tool-call reports and the files' times, not from a provider's log.

## Why

Two Ampsio tasks failed `retry_limit` on 2026-12-03 although every commit had succeeded: files other
writers changed in the run's claims were charged to the run, and a round is free only when a session
of the run called `report_deviation` with `leaveUncommitted`, which a session that has ended cannot do.
A shell write is not in any edit log, so who wrote a file can't be read from 10db's own records; when
the session last could write is, and no session writes after it. The session's end alone was too late
a cut-off: the 13:47:35Z write came 12 s after the lane's last commit, while its session may still
have been writing its final message.

## Who writes Your Folder while a lane holds it

The Ampsio folder, its 10db database and the Codex rollouts sit outside what a lane's sandbox may
read, so the writer at 13:47:35Z is **not established** from the records. From the code, Your Folder
is written by more than the holding lane:

- **Yes, Your Folder can be written by more than the holding lane.**
- **10db's own step check.** `verify` runs the project's check in the run's checkout
  (`projectAtCheckout(project, checkout)`), which in Your Folder is the builder's folder, as soon as a
  session ends with nothing uncommitted, and a pass's turn check runs there too. A check that runs the
  project's generators writes their output in the folder. It runs only after `verify`, so it can be
  the 13:47:35Z writer only if a whole round (session end, check, send-back, new session) fit between
  13:47:23Z and the failure in the same minute.
- **The builder's own processes** in the folder: a dev stack (`make watch`) or a generator reacting
  to the lane's backend change. A Django `makemigrations` plus an API client generator writes exactly
  `ingest/migrations/0014_*.py`, `types.gen.ts` and `zod.gen.ts`. This is the likeliest writer at
  13:47:35Z: 12 s after the lane's last commit, before the `verify` that failed it.
- **10db's git work** under the folder hold (`parkLane`, `putBackAtStart`, base merges, branch cuts, a
  pass's open and settle), attended chats and a terminal takeover (`2026-11-15`), and the builder's own
  edits. The lane's own `commit` tool is not one: 10db's git runs no repository hook
  (`core.hooksPath` is `/dev/null`, `git/daemon-config.ts`).

To confirm, compare around 13:47:35Z the lane's `sessions.ended_at`, its `gate.started` events and
whether the builder's dev stack ran. Whichever wrote, the files' times follow the session's last write
(or fall between its sessions), so this rule sets them aside.

## Limits

- A foreign write made while the session was still writing has a time before the cut-off and is still
  charged, unless the session names it.
- A command the session left running after it ended, outside the runner's view, could write later
  and be set aside; the runner moves the cut-off for every change it sees to those commands.
- A deletion has no time and is charged as before.
- `parkLane` commits every changed path whose claim the run holds, so a path set aside can ride onto
  a parked lane. Skipping set-aside paths there is a follow-up.
- Only the modification time is read: the change time moves with extended attributes the system writes.
