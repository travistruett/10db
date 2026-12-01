# Task 8: replay at done, kept with the verdict

**Size:** Core (what leaves the Mac, and a write that must stay whole across stops and restarts).

## Files

- `apps/daemon/src/pictures/pictures.ts`:
  - `judgeAfter`: once the verdicts are final (not on the unsettled retry's first pass), the task's stories are the
    newest story of each verdict route, read as `reportedFor(ScreenKind.After, …)` reads its rows. With a story on
    any route, `composeAndKeep` runs even when no route is `changed`.
  - `composeAndKeep`: after `untilNoBefore` and `composeRoutes` (unchanged), when the task has stories it asks one
    `{ kind: StoryRun.Replay, projectId, passId, taskId, turnId: null }` and waits for its run's result (a
    `Map<TaskId, waiter>`). A replay aborted to give way to a before is requeued by the queue and the wait goes on. A
    dropped replay, a declined ask included, resolves with `StoryFailure.BrowserOff` or `Stopped`. The wait also ends
    at once on `composeAndKeep`'s own abort signal (a stop), which keeps nothing. Then `keepVerdict` once, with the
    replayed routes.
  - A new after of the same task that ends while a replay runs: its `judgeAfter` asks a new replay, the queue aborts
    the older one (`dropped`), and the older compose resolves `Superseded` and keeps nothing. The newest after and its
    stories win.
  - The pump runs a replay through task 7's `siteFor` (as an after: a separate copy's own app, a pass's copy, else
    the shared app; a local copy's after comes at SHIPPED, so its replay does too). Per story route, in the verdict
    route's viewport and theme, `fixedTime = pageTimeFor(ScreenKind.After, taskId)`: `playStory` with
    `frames: true` and the scan; an `elsewhere` start signs in once more. A played story's frames are decoded and
    `stepGif` makes the GIF; over `GIF_MAX_BYTES` it is not kept (`StoryFailure.TooBig`). Each route
    gets `RouteSteps`: `{ shown: true, failedStep: null, why: null }`, or `shown: false` with the first step not ok
    and its `StoryFailure`, or the run's (`NotLoaded`, `Stopped`, `BrowserOff`): keys only (stored as keys; sentences looked up when text is written).
  - Which routes replay: only story routes that are verdict routes. The verdict exists only for a route with a kept
    after, so a GIF row is always keyed by that route's `afterId` (the composites' primary key) and carries the
    verdict route's `beforeId` (null for `after_only` or `unsettled`). A story route with no verdict route (its after
    kept no picture) has no row to key a GIF on, so it is not replayed: it is logged with `StoryFailure.NoAfter` and
    posts nothing, as a route with no after does today.
  - `keepVerdict(taskId, verdicts, composed, replayed)`: each verdict route gains `steps` (null with no story); for a
    route with a GIF, its PNG composites are left out and one row is kept: `afterId` and `beforeId` of the verdict
    route, its look, `format: PictureFormat.Gif`, `caption` the story's first caption, `alsoIn` null. Before the
    write, each `RouteSteps.why` sentence (`STORY_FAILURE_TEXT` of the stored key) and the GIF row's caption pass `scanOutbound`; a
    flagged caption is kept as null. One write, as
    today; `composing` holds `outlook` (`wait`) and `onAfterCapture` until it ends. A stop keeps nothing: start-up's
    catch-up asks the after again and the replay runs again.
  - Logs: `replayed a story` per route (route, steps, ok, bytes, ms) and the why of one that failed.
- `apps/daemon/src/pictures/picture-files.ts`: `writePicture(dataDir, bytes, format = PictureFormat.Png)` writes
  `<sha256>.gif` for a GIF; `picturePath` and `removeUnnamed` find either extension. Check `prune.ts` and
  `removeUnnamed`'s sweep (`designCheckNames`, composite names) still name a `.gif` file.
- `apps/daemon/src/pictures/AGENTS.md`: the replay bullet (when it runs, where, what it keeps, the give-way, the
  fallback).

## Interfaces

Implements `writePicture(dataDir: string, bytes: Uint8Array, format?: PictureFormat): { sha256: string; storedPath: string }`
and `picturePath: (dataDir: string, sha256: string, format?: PictureFormat) => string`.
Calls `playStory(input: StoryInput): Promise<StoryPlay>`, `stepGif(frames: readonly DecodedPicture[]): Uint8Array`,
`decodePicture(png: Uint8Array): DecodedPicture`, `captureStep(queue: CaptureQueue, event: CaptureEvent): CaptureStep`,
`replacePictureComposites(ctx: WriteContext, taskId: TaskId, rows: readonly NewPictureComposite[]): string[]` (with
`format` and nullable `beforeId`), `savePictureVerdict` (routes carrying `steps`).

## States handled

"After capture kept, a route has a story | Verdict made"; "Replaying | Every step plays …"; "Replaying | A step fails
…"; "Replaying | Stop, shutdown, daemon restart"; "Replaying | App address change, take-out, pass copy dropped";
"Replay queued | Browser refused"; "Story or replay asked | Queue closed, browser refused, the pass holding"
(the waiter side); "Replaying | A new after of the same task ends"; "Replaying | `composeAndKeep`'s abort"; "Verdict
made | A story route has no after picture"; "Rehearsing or replaying | A before is asked" (the driver side); "Verdict kept | A
reopened task's new after".

## Tests

None of its own: task 9 extends the Slack post's wiring case to run a story through the fake camera's replay to the
posted GIF. A bug review finds that escaped gets its regression test on the cheapest rung.

## Spec

§4.2 "Rehearsal and replay"; §2.5 "States of an after, its retry and the post"; §9 "Load and caps".
