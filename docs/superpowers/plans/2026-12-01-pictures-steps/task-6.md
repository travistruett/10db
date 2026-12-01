# Task 6: stories on the capture queue

**Size:** Core (a pure rule table the launch wait depends on).

## Files

- `apps/daemon/src/pictures/capture-queue.ts`:
  - `StoryRun`, `CaptureKind`; `CaptureRequest.kind: CaptureKind`; `CaptureRequest.reportId?` (a rehearsal's story
    row); `CaptureEvent` `lane_idle`; `CaptureStep.dropped`.
  - `sameAsk`: a rehearsal is the same ask as another rehearsal of the same `reportId`; a replay as another replay of
    the same task.
  - **The exception to the dedupe:** a rehearsal is never dropped as equal to a waiting one of the same `reportId`:
    it carries a newer story, so it replaces the waiting one, which goes in `dropped` (as a turn picture replaces its
    task's). A replay asked while one of the same task waits replaces it the same way; asked while one of the same
    task loads, it aborts the loading one (in `dropped`: the newest after and its stories win) and waits. A rehearsal
    asked while one of the same `reportId` is loading is no duplicate either: the loading one finishes (and
    `keepStoryRehearsal` discards it) and the newer story queues.
  - **Every story ask the queue declines is in `dropped`:** the queue `closed`, the browser `refused`, the pass
    `holding` (abandoning); a story request is never deferred as an after is. While `fetching` it waits, as a before
    does.
  - `ask` of a **before** while a rehearsal or replay is loading (and not already aborted): `abort: true`, and the
    loading story request goes back to the front of `waiting` (not in `dropped`), so it starts right after the before.
  - `start`: the first before, else the first rehearsal, else the first waiting.
  - Drops (into `dropped`, aborting a loading one of theirs): `turn_started` and the new `lane_idle` drop the task's
    rehearsals; `taken_out` and `app_changed` drop rehearsals and replays as they drop everything of the task or
    project; `pass_holding` drops the pass's rehearsals and replays (they are not deferred as afters are);
    `pass_dropped`, `browser: refused` and `shutdown` drop every story request of theirs. `pass_holding` drops the
    pass's waiting story requests into `dropped` whatever is loading, an after included.
  - `signing_off` drops the task's rehearsals.
- `apps/daemon/src/pictures/pictures.ts`: only what keeps typecheck green: `CaptureRequest.kind` widens, so the
  pump and every `ScreenKind` switch over a request handle the story kinds; until task 7 the pump ends a story
  request at once (`{ kind: 'done' }`) and runs nothing, and `capture` is never called with one.
- `apps/daemon/src/pictures/AGENTS.md`: the queue bullet gains the two kinds, their order and the give-way.

## Interfaces

Implements `StoryRun`, `CaptureKind`, `CaptureRequest.reportId`, the `lane_idle` event and `CaptureStep.dropped`, as the
index quotes them. `captureStep(queue: CaptureQueue, event: CaptureEvent): CaptureStep` keeps its signature.

## States handled

"Story reported | Browser free / busy / fetching / refused"; "Rehearsal queued | A second story for the same route";
"Queued or rehearsing | Turn ends, session ends, turn starts, take-out, app address change, pass abandoning, pass copy
dropped"; "Queued or rehearsing | Sign-off"; "Rehearsing or replaying | A before is asked"; "Replay queued | Browser
refused"; "Story or replay asked | Queue closed, browser refused, the pass holding"; "Replaying | A new after of the
same task ends" (the queue side).

## Tests (core: a pure rule table the launch wait depends on)

Extend `apps/daemon/src/pictures/capture-queue.test.ts` with one table case (`it.each` over rows: start state, event,
expected `waiting`, `loading`, `abort`, `dropped`): a before asked while a replay loads aborts it and queues it first
behind the before; `start` takes before, then rehearsal, then the rest; a newer rehearsal of one report replaces the
waiting one (in `dropped`); a rehearsal asked while its pass holds, or while the queue is closed, comes back in
`dropped`; `pass_holding` while an after loads drops the pass's waiting replay; `lane_idle` aborts its task's loading rehearsal and leaves its replay; `browser: refused` drops a waiting
replay into `dropped`. Prove it red first. Value card: `protects=a before never waits behind a story, and a dropped
story is named; fails_when=a story holds the browser through a before, or a waiter is never told; why_new=core: the
queue's rule table; no_claim=the driver re-runs what was requeued`.

## Spec

§4.2 "Rehearsal and replay" (its table); §9 "Load and caps".
