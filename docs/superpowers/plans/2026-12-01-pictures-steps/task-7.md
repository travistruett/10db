# Task 7: rehearsal through `report_pages`

**Size:** Core (what an agent may make the signed-in browser do).

## Files

- `apps/daemon/src/mcp/report-pages.ts`: `judgeStories(input: { readonly stories: readonly PageStory[];
  readonly accepted: readonly string[]; readonly areaRoutes: readonly string[];
  readonly flagged: (text: string) => boolean }): { readonly kept: { readonly route: string; readonly steps: readonly StoryStep[] }[];
  readonly refused: StoryAnswer[] }`. A story is refused (status `refused`, why) when its route is not among the
  accepted (kept) routes, a `goto` route is one `keptRoute` refuses, or `flagged` hits a caption, a value or a
  target string (`name`, `label`, `text`, `testId`). Each refusal's `why` is a fixed sentence naming the kind and the
  step number, never the flagged text. The
  kept story's route is the kept form of its route.
- `apps/daemon/src/mcp/tools.ts` `report_pages`:
  - Judge `routes ∪ stories[].route` as today; insert the new routes; for each kept story, `setTaskPageStory` on its
    route's report row (one write).
  - Refusal (`judgeReportedRoutes`' `refusal`): a separate copy's task is accepted when the project sets
    `copyAppCommand` (spec §2.2: `report_pages` is accepted wherever `takesPictures` can be true).
  - Outside the write: `pictures.rehearse(reportId, REHEARSAL_ANSWER_MS)` for each kept story, sharing one 25 s
    budget (`REHEARSAL_ANSWER_MS = 25_000`), then `record` the output with `stories` (refused ones included). A retry
    with the same `opId` answers the recorded output.
  - The tool's description (`TOOL_DESCRIPTIONS.report_pages`) adds: "Optional stories: up to 12 steps a route
    (click, fill, select, press, wait_for, goto), each with a caption of at most 80 characters, targets by role and
    name, label, text or test id. 10db rehearses a story at once and answers each step's result; a story it could
    not finish in time is answered in your next tool call. When the task is done it is replayed into a GIF. The steps
    run as the app's dev login test user and must be safe to repeat: they run at least twice (a rehearsal and a
    replay), and again whenever another picture interrupts a run."
- `apps/daemon/src/mcp/server.ts` `createMcpHandler`: for a lane session, after any tool answers (JSON or
  `ToolImages`), `deps.pictures?.takeStoryNotes(workstreamId)` and, when it holds lines, one more text block
  `10db: <lines>`. Errors answer as today, also carrying the notes.
- `apps/daemon/src/pictures/pictures.ts`:
  - `rehearse(reportId, waitMs)`: answers `not_rehearsed` at once, with why, when the project has no app address,
    the browser is `refused`, the task is in a local copy ("replayed when the copy ships") or the story row has no
    story; otherwise asks `{ kind: StoryRun.Rehearsal, projectId, passId, taskId, turnId, reportId }` and waits for
    the run or `waitMs`, whichever first. On time-out it answers `rehearsing` (loading) or `queued` and marks the
    waiter to carry: its result becomes a note for the task's workstream. A carried waiter whose run never reports
    (dropped later, superseded by a newer story, the daemon stopping) gets one fixed note instead: "The story for
    /x was not rehearsed; it is replayed when the task is done." Each waiter answers or notes exactly once.
  - The pump runs a rehearsal through a `siteFor(request, signal)` taken out of `capture`'s prelude (port,
    `shootableAddress`, `resolveSite` as for an after, `appUp`, the kept storage state or `runSignIn`), unchanged
    for captures. It plays with `frames: false`, the project's first viewport and theme (`firstOfMatrix`), the area
    routes, `fixedTime` now and `flagged = (t) => scanOutbound(t).length > 0`. A `StoryPlay.elsewhere` signs in
    once more and plays again, as `capture` does. Results and notes carry only `StoryFailure` keys (sentences looked up in `STORY_FAILURE_TEXT` for text) and kept
    routes the player answered; the note's route is the kept route. The result is kept with `keepStoryRehearsal`; when it answers
    false (a newer story) the result is discarded and the waiter answers `not_rehearsed`, `StoryFailure.Superseded`.
  - `CaptureStep.dropped` rehearsals, declined asks included, answer their waiter `not_rehearsed` with a fixed reason
    for the event ("the turn ended", "the app address changed", "the browser is not available", "the daemon is
    stopping"…). A rehearsal aborted to
    give way to a before answers nothing: it runs again.
  - Bus: `pass.turn_ended` (any ending) and `session.ended` (the session's task) apply `lane_idle`.
  - `takeStoryNotes(workstreamId)` hands out each carried result once: "The story for /settings: passed (3 steps)."
    or "…: step 2 failed: no element matched the step's target." (the `NoMatch` sentence; never the target) Notes live in memory; a restart loses them, and the story
    stays unrehearsed (the replay still runs).
- `McpDeps.pictures`' type gains `rehearse` and `takeStoryNotes`.
- Docs: `apps/daemon/src/mcp/AGENTS.md` (stories, the 25 s answer, carried notes), `apps/daemon/src/pictures/AGENTS.md`
  (rehearsal: where it runs per workspace mode, what it keeps).

## Interfaces

Implements `rehearse(reportId: TaskPageReportId, waitMs: number): Promise<StoryAnswer>`,
`takeStoryNotes(workstreamId: WorkstreamId): string[]` and `judgeStories` above. Calls
`setTaskPageStory(ctx: WriteContext, input: { readonly reportId: TaskPageReportId; readonly steps: readonly StoryStep[] }): string`,
`keepStoryRehearsal(ctx: WriteContext, input: { readonly reportId: TaskPageReportId; readonly rehearsal: StoryRehearsal }): boolean`,
`getTaskPageReport(db: DbReader, id: TaskPageReportId): TaskPageReportRow`, `playStory(input: StoryInput): Promise<StoryPlay>`,
`captureStep(queue: CaptureQueue, event: CaptureEvent): CaptureStep`.

## States handled

Every "Story reported", "Rehearsal queued", "Rehearsing" and "Queued or rehearsing" row of the index's table.

## Tests

One table test in `apps/daemon/src/mcp/report-pages.test.ts` (new file; core: the gate on what an agent may make the
signed-in browser do) over `judgeStories`: a story on a route not accepted, a `goto` to a non-area path, a caption the
scan flags, a value the scan flags, a target name the scan flags (the refusal's `why` holds no part of it), and a story kept with its route in kept
form. Prove it red first. Value card:
`protects=an agent's story reaches only page areas and sends no flagged text; fails_when=the story judge lets one
through; why_new=core: permissions of an agent over the signed-in browser; no_claim=landings during the play (the live
case)`. The rest is covered by task 6's table and task 5's live case.

## Spec

§4.1 "The story and its limits"; §4.2 "Rehearsal and replay" (per workspace mode); §6 "Provider parity".
