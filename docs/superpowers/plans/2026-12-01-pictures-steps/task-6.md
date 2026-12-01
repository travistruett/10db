# Task 6: stories on the capture queue

**Size:** Core (a pure rule table the launch wait depends on).

## Files

- `apps/daemon/src/pictures/capture-queue.ts`:
  - `StoryRun`, `CaptureKind`; `CaptureRequest.kind: CaptureKind`; `CaptureRequest.reportId?` (a rehearsal's story
    row); `CaptureEvent` `lane_idle`; `CaptureStep.dropped`.
  - `sameAsk`: a rehearsal is the same ask as another rehearsal of the same `reportId`; a replay as another replay of
    the same task.
  - `ask` of a rehearsal replaces a waiting rehearsal of the same `reportId` (as a turn picture replaces its task's);
    the replaced one is in `dropped`. A rehearsal is never asked while the browser is `refused` (it answers at once,
    the caller says why); while `fetching` it waits, as a before does.
  - `ask` of a **before** while a rehearsal or replay is loading (and not already aborted): `abort: true`, and the
    loading story request goes back to the front of `waiting` (not in `dropped`), so it starts right after the before.
  - `start`: the first before, else the first rehearsal, else the first waiting.
  - Drops (into `dropped`, aborting a loading one of theirs): `turn_started` and the new `lane_idle` drop the task's
    rehearsals; `taken_out` and `app_changed` drop rehearsals and replays as they drop everything of the task or
    project; `pass_holding` drops the pass's rehearsals and replays (they are not deferred as afters are);
    `pass_dropped`, `browser: refused` and `shutdown` drop every story request of theirs.
  - `signing_off` drops the task's rehearsals.
- `apps/daemon/src/pictures/AGENTS.md`: the queue bullet gains the two kinds, their order and the give-way.

## Interfaces

Implements `StoryRun`, `CaptureKind`, `CaptureRequest.reportId`, the `lane_idle` event and `CaptureStep.dropped`, as the
index quotes them. `captureStep(queue: CaptureQueue, event: CaptureEvent): CaptureStep` keeps its signature.

## States handled

"Story reported | Browser free / busy / fetching / refused"; "Rehearsal queued | A second story for the same route";
"Queued or rehearsing | Turn ends, session ends, turn starts, take-out, app address change, pass abandoning, pass copy
dropped"; "Rehearsing or replaying | A before is asked"; "Replay queued | Browser refused".

## Tests (core: a pure rule table the launch wait depends on)

Extend `apps/daemon/src/pictures/capture-queue.test.ts` with one table case (`it.each` over rows: start state, event,
expected `waiting`, `loading`, `abort`, `dropped`): a before asked while a replay loads aborts it and queues it first
behind the before; `start` takes before, then rehearsal, then the rest; a second rehearsal of one report replaces the
first; `lane_idle` aborts its task's loading rehearsal and leaves its replay; `browser: refused` drops a waiting
replay into `dropped`. Prove it red first. Value card: `protects=a before never waits behind a story, and a dropped
story is named; fails_when=a story holds the browser through a before, or a waiter is never told; why_new=core: the
queue's rule table; no_claim=the driver re-runs what was requeued`.

## Spec

§4.2 "Rehearsal and replay" (its table); §9 "Load and caps".
