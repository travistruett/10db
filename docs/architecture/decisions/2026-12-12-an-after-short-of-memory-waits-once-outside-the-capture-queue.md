# A pull-request copy's after that memory refused waits once, outside the capture queue

- **Date:** 2026-12-12

## Decision

When admission refuses the start of a pull-request copy's app for a task's after, `pictures.ts` waits once, for
at most 3 minutes (`ROOM_WAIT_MS`), for a start to be let in (`AppRuntime.untilRoom`), then asks the after again.
The floor and the budget are unchanged, and the hold that follows checks admission again.

- The wait runs apart from the capture queue and stops, reserves and leases nothing.
- It is per task and latest run, so nothing extends it or starts a second one.
- While it waits, `outlook` answers `wait` and the copy's teardown waits for it.
- The after is asked again only if the task's run, the copy and its batch's runs are the same. A task that was
  cancelled or reopened, or that has its after, is left without a word.
- When it ends without a picture, every destination is told "memory was too short to start the separate copy's
  own app".

A miss is one of four sentences (`SiteMiss`): memory, teardown, no app, or a start that failed. Admission marks a
memory refusal (`noRoom`), so no sentence is matched to find one.

A befores, pass-page, rehearsal or replay miss gets no wait. The wait is kept in memory: after a restart,
start-up's catch-up of the last hour's missed afters is what asks again.

## Why

A shortage seen on the Mac was short-lived, and its post said there was no app to shoot. A wait inside a capture
would hold every other picture, since the queue runs one at a time. 3 minutes ends inside the 5 minutes a
destination waits for pictures and the 6 minutes a copy's teardown waits.

Turned down: a lower floor or a start over the budget (the floor protects the Mac and its containers), the shared
app (it does not run the copy's work), and retrying until it fits (the teardown and the post need an end).
