# Pictures: live-data noise, then steps the lane shows

**Sizes.** Task 1, the verdict-noise fix: **Feature**, Core-reviewed (the verdict decides what leaves the Mac), its own
pull request, landing first. Tasks 2-10, milestone 3 (step GIFs): **Core** (agent-written steps drive a signed-in
browser and write to the dev app).

- Spec: `docs/superpowers/specs/2026-11-30-10db-pictures-that-show-the-change-design.md` §2.3, §4, §6-§9 (amended by
  task 2 for option B).
- Research: the GIF research of 2026-12-01 (option B measured: an 800-wide zoomed step GIF of 4 frames is 74,923
  bytes and 0.79 CPU-s; a 3-step story replays in 2.1 s after a 1.7 s page load).
- Module notes: `apps/daemon/src/pictures/AGENTS.md`, `apps/daemon/src/mcp/AGENTS.md`, `apps/daemon/AGENTS.md`.

## Brief

**What changes for you.**

- *Now (task 1):* a page whose only differences are counts, dates, times, "3 minutes ago" or a greeting is "Looked
  the same", and its caption no longer reads them. What the page itself marks as live (a timer, a marquee, a
  `<time>`, or anything a project tags `data-10db-live`) is set aside too, and 10db's own sidebar status is tagged so. On the "Board: UI work" post, the 751→753
  count, the column counts, "step 4 of 5" and the status dot drop out; Ampsio's "Friday, November 27" and "Good
  evening" drop out.
- *Then (milestone 3):* a lane can add a short story to `report_pages`: up to 12 steps (click, fill, select, press,
  wait for, go to), each with a caption. 10db rehearses it at once in the pictures browser and tells the lane which
  step failed. When the task is done 10db replays it and posts a GIF: its first frame is the result, captioned
  "Result", then one zoomed, numbered, captioned frame per step ("2/3 Type …") with the acted-on element outlined. It
  loops, so Slack with animation off still shows the result. A change you only see after a click now shows.

**What it buys.** The post stops reading live data as the change, and a change behind a click gets a picture. A step
GIF needs no before, so Codex lanes (whose befores are often dropped) get a real picture too.

**What could go wrong, and how we'd know.**

- *A real change hidden as noise:* a task whose whole change is a number (a count fix) reads "Looked the same". The
  verdict log line gains how many lines and clusters were set aside as live, so a miss shows in the log.
- *The task's own card moving on 10db's board* still reads as a change: it is a row leaving, not a clock or a
  counter. Honest, and rare outside 10db's own UI.
- *A story that writes twice* (rehearsal and replay) fails at replay ("step 3 failed: …"); the post falls back to
  milestone 2's image and says which step. Stories run only as the dev login's fictional user, on page-area routes.
- *A replay holding the browser while a task launches:* a replay or rehearsal gives way to a before (it is stopped
  and runs again right after), so a launch never waits behind it.
- *A caption injected into the app's page:* captions are agent text drawn over a signed-in page, so they are escaped
  as text; the live test checks a caption holding markup fetches nothing.
- *Page text leaking through a failure:* a failed step's reason is one of a few fixed sentences, never an error
  message or the agent's target text, and passes the outbound scan before it is kept.

**Calls you might disagree with.**

1. Noise is judged by the form of the text (digits, dates, times, greetings) plus what the page declares live (timer,
   marquee, `<time>`, `data-10db-live`; not status, log or aria-live, which 10db's UI uses for real notices), not by
   the task's diff. The diff rule would also catch the status label and the moved card, but it hides behaviour
   fixes whose visible effect is data (a filter or sort fix), and needs diff text from committed and uncommitted work.
2. A route with a replayed story posts its GIF in place of its before/after image (one image a route), and posts it
   even when the route "looked the same" before the clicks.
3. A rehearsal answers the lane in text only. The spec allowed sending its final frame to the lane's model; that is
   cut here (cost if wrong: a lane fixes its story from step text alone).
4. A rehearsal runs ahead of afters and turn pictures (the lane is waiting on it), behind befores.
5. The tool waits at most 25 s for a rehearsal, then answers "queued" or "rehearsing" and hands the result to the
   lane's next tool answer, on every provider alike.

**What we need from you.** Nothing. Writes in the dev app (decided today) and the Slack and Linear checks (§4.3) are
settled.

---

## Global Constraints

- No model call anywhere in this plan. Everything runs on the Mac.
- `.claude/rules/code-style.md` and `.claude/rules/testing.md` bind every card. Constants are `as const` objects; zod at
  every boundary (the MCP input, rows read back, the page script's answer); typed errors.
- Only `pictures/playwright.ts`, `pictures/playwright-camera.ts`, `lane-browser/playwright-driver.ts` and the new
  `pictures/story-player.ts` touch `playwright-core`; only `playwright.ts` loads it.
- A story starts on, `goto`s to and lands on only a route `keptRoute` accepts. A step that lands elsewhere ends the
  story there. Captions, `fill`/`select` values and each step's aria text pass `scanOutbound`; a flagged one ends the
  story (at report time: the story is refused).
- Page scripts are 10db's own fixed strings (`EVIDENCE_SCRIPT`'s rule), never page-, project- or agent-supplied code.
  Agent text reaches the page only as escaped text inside 10db's overlay HTML, and as Playwright `fill` values.
  `showOverlay` is in the pinned `playwright-core` 1.65.0 (the research rendered stills with it); the implementer
  confirms its type in `types/types.d.ts` before relying on it.
- A before always goes first: a rehearsal or replay loading when a before is asked is aborted and queued again right
  behind it.
- Caps: 12 steps, 80-character captions, 200-character values, 20 s a story after its page loads, one rehearsal per
  newly reported story, one replay per after capture; a GIF at most 800 px wide and 3 MB, about 1.4 s a step frame
  and 2.2 s for the result frame; gifenc 1.0.3 (MIT), pinned exactly.
- Posts: at most `MAX_POSTED_IMAGES` (4) images in Linear and the PR, 3 in Slack (the cut lands separately as
  `fix/slack-three-pictures`).
- Migrations are **forward-only**: `v0.1.0` is released (`.release-please-manifest.json`), so `packages/db/AGENTS.md`'s
  forward rule applies and the baseline is never regenerated (that would stop the builder's daemon with
  `StaleSchemaBaselineError`). The task that changes `schema.ts` runs `pnpm --filter @10db/db generate --name <name>`
  and commits the new file (task 1: one; task 3: two, the added column before the rebuild that makes `before_id`
  nullable). Task 10 renumbers the branch's migrations after its final merge of `main` if `main` took their numbers.
  Only one open pull request adds migrations at a time. The root `AGENTS.md` sentence on regenerating the baseline is
  stale; task 2 fixes it.
- A failed step's `why` is a `StoryFailure` KEY (a fixed kind, never an error message or target text); the sentence for a key
  is looked up (`STORY_FAILURE_TEXT`) when text is written, so rewording one never breaks a stored row. `judgeStories` scans
  targets, captions and values; the sentence text passes `scanOutbound` before `keepVerdict`.
- Docs are part of done: each card updates the module notes it names.

## Provider parity

| Provider | Noise fix | Stories |
| --- | --- | --- |
| Claude plan | Same rule, no model | `report_pages` takes stories; a rehearsal answers inside the call when done within 25 s, else in the next tool answer |
| Claude through Bedrock or an API key | Same | Same as a Claude plan: the tool is 10db's, the account changes nothing |
| ChatGPT/Codex plan | Same | Same tool and answers. 10db sets its own server's tool timeout for lanes to the project's human wait plus 5 minutes on both agents (`runner/runner.ts`, `toolTimeoutMs`; Codex's `tool_timeout_sec` in `sessions/codex-lane-config.ts`), so 25 s binds neither; it only keeps the lane moving. Codex befores are dropped more often, so a story is the likeliest real picture there |

No provider lacks anything here. A lane that never adds a story gets milestone 2's post.

## Interfaces

Task 1 (noise):

```ts
// packages/contracts/src/task-screens.ts
export const LIVE_BOXES_MAX = 400;
export const LiveBox = z.object({
  x: z.number(), y: z.number(), width: z.number().min(0), height: z.number().min(0),
  /** The element's own text, at most 200 characters. */
  text: z.string().max(200),
  /** The page marks it live: role timer or marquee, <time>, or data-10db-live. */
  declared: z.boolean(),
});
export type LiveBox = z.infer<typeof LiveBox>;

// apps/daemon/src/pictures/camera.ts: Shot gains
readonly liveBoxes: readonly LiveBox[];   // in page (document) coordinates; [] unless keepPage

// apps/daemon/src/pictures/live-text.ts
export const LIVE_TEXT_SCRIPT: string;
export interface LiveMask { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export function liveForm(text: string): string;
export function liveLinePair(removed: string, added: string): boolean;
export function liveMasks(before: readonly LiveBox[], after: readonly LiveBox[]): LiveMask[];
/** The texts of a shot's declared-live boxes, stripped from its aria snapshot's accessible names before diffing. */
export function declaredTexts(boxes: readonly LiveBox[]): string[];

// apps/daemon/src/pictures/picture-diff.ts (a trailing parameter, default []: painted into pixelmatch's ignoreMask with motion)
export function comparePictures(before: DecodedPicture, after: DecodedPicture,
  motion: ReadonlySet<number>, live?: readonly LiveMask[]): Comparison;
export function comparePages(before: DecodedPicture, after: DecodedPicture,
  motion: ReadonlySet<number>, live?: readonly LiveMask[]): PageComparison;
```

```ts
// apps/daemon/src/pictures/aria-caption.ts (the trailing parameter defaults to none)
export function ariaWords(before: string, after: string,
  live?: { readonly before: readonly string[]; readonly after: readonly string[] }): string[];
export function ariaCaption(before: string, after: string,
  live?: { readonly before: readonly string[]; readonly after: readonly string[] }): string | null;
``` `packages/db` `task_screens` gains
`live_boxes` (json `LiveBox[]`, not null, default `[]`); `TaskScreenRow.liveBoxes` and `ScreenToKeep.liveBoxes`.

Milestone 3:

```ts
// packages/contracts/src/page-story.ts
export const STORY_STEPS_MAX = 12;
export const STORY_CAPTION_MAX = 80;
export const STORY_VALUE_MAX = 200;
export const StoryRole = z.enum(['button', 'link', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox',
  'switch', 'tab', 'menuitem', 'option', 'heading', 'row', 'cell', 'listitem', 'dialog', 'spinbutton', 'slider']);
export const StoryKey = z.enum(['Enter', 'Escape', 'Tab', 'Space', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown',
  'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);
export const StoryTarget = z.union([
  z.strictObject({ role: StoryRole, name: z.string().min(1).max(STORY_VALUE_MAX) }),
  z.strictObject({ label: z.string().min(1).max(STORY_VALUE_MAX) }),
  z.strictObject({ text: z.string().min(1).max(STORY_VALUE_MAX) }),
  z.strictObject({ testId: z.string().min(1).max(STORY_VALUE_MAX) }),
]);
export type StoryTarget = z.infer<typeof StoryTarget>;
export const StoryStep = z.discriminatedUnion('action', [ /* click{target}, fill{target,value}, select{target,value},
  press{target?,key}, wait_for{target}, goto{route}; each with caption: z.string().min(1).max(STORY_CAPTION_MAX) */ ]);
export type StoryStep = z.infer<typeof StoryStep>;
export const PageStory = z.strictObject({ route: z.string().min(1).max(512),
  steps: z.array(StoryStep).min(1).max(STORY_STEPS_MAX) });
export type PageStory = z.infer<typeof PageStory>;
export const StoryStepResult = z.object({ step: z.int().min(1), ok: z.boolean(),
  landed: z.string().nullable(), why: z.enum(StoryFailure).nullable() });   // StoryFailure is declared first in the file
export type StoryStepResult = z.infer<typeof StoryStepResult>;
export const RehearsalOutcome = { Passed: 'passed', Failed: 'failed', NotRehearsed: 'not_rehearsed' } as const;
export type RehearsalOutcome = (typeof RehearsalOutcome)[keyof typeof RehearsalOutcome];
export const StoryRehearsal = z.object({ storyAt: Timestamp, outcome: z.enum(RehearsalOutcome),
  steps: z.array(StoryStepResult), why: z.string().nullable(), at: Timestamp });
export type StoryRehearsal = z.infer<typeof StoryRehearsal>;
export const StoryStatus = { ...RehearsalOutcome, Queued: 'queued', Rehearsing: 'rehearsing', Refused: 'refused' } as const;
export type StoryStatus = (typeof StoryStatus)[keyof typeof StoryStatus];
export const StoryAnswer = z.object({ route: z.string(), status: z.enum(StoryStatus),
  steps: z.array(StoryStepResult), why: z.string().nullable() });
export type StoryAnswer = z.infer<typeof StoryAnswer>;
export const RouteSteps = z.object({ shown: z.boolean(), failedStep: z.int().min(1).nullable(),
  why: z.enum(StoryFailure).nullable() });
export type RouteSteps = z.infer<typeof RouteSteps>;
export const StoryFailure = { NoMatch: 'NoMatch', ManyMatched: 'ManyMatched', TimedOut: 'TimedOut', LandedOff: 'LandedOff',
  Flagged: 'Flagged', NotLoaded: 'NotLoaded', Stopped: 'Stopped', TooBig: 'TooBig', NoAfter: 'NoAfter',
  BrowserOff: 'BrowserOff', Superseded: 'Superseded' } as const;   // the KEYS: rows store these, never a sentence
export type StoryFailure = (typeof StoryFailure)[keyof typeof StoryFailure];
/** The fixed sentence for each key, looked up when text is written. */
export const STORY_FAILURE_TEXT: Record<StoryFailure, string> = { NoMatch: "no element matched the step's target",
  ManyMatched: "more than one element matched the step's target", TimedOut: 'the step timed out',
  LandedOff: 'the step landed off the page areas', Flagged: 'the outbound scan flagged the step or its page',
  NotLoaded: 'the page did not load', Stopped: 'the replay was stopped', TooBig: "the steps' picture was over 3 MB",
  NoAfter: 'the route had no after picture', BrowserOff: 'the browser is not available',
  Superseded: 'a newer story or after replaced it' };
export const PictureFormat = { Png: 'png', Gif: 'gif' } as const;
export type PictureFormat = (typeof PictureFormat)[keyof typeof PictureFormat];

// packages/contracts: RoutePictureVerdict gains   steps: RouteSteps.nullable().optional()
// McpToolInputs.report_pages gains                stories: z.array(PageStory).max(REPORTED_ROUTES_MAX).optional()
// McpToolOutputs.report_pages gains               stories: z.array(StoryAnswer).optional()

// packages/db/src/store/task-page-reports.ts (task_page_reports gains story json, story_at, rehearsal json)
export function setTaskPageStory(ctx: WriteContext, input: { readonly reportId: TaskPageReportId;
  readonly steps: readonly StoryStep[] }): string;                 // answers the new storyAt
export function keepStoryRehearsal(ctx: WriteContext, input: { readonly reportId: TaskPageReportId;
  readonly rehearsal: StoryRehearsal }): boolean;                  // false when the story changed since
export function getTaskPageReport(db: DbReader, id: TaskPageReportId): TaskPageReportRow;
// packages/db/src/store/picture-verdicts.ts: NewPictureComposite gains format: PictureFormat; beforeId becomes TaskScreenId | null

// apps/daemon/src/pictures/capture-queue.ts
export const StoryRun = { Rehearsal: 'rehearsal', Replay: 'replay' } as const;
export type StoryRun = (typeof StoryRun)[keyof typeof StoryRun];
export type CaptureKind = ScreenKind | StoryRun;
// CaptureRequest.kind becomes CaptureKind; CaptureRequest gains  readonly reportId?: TaskPageReportId  (a rehearsal's story)
// CaptureEvent gains  | { readonly kind: 'lane_idle'; readonly taskId: TaskId }
// CaptureStep gains   readonly dropped: readonly CaptureRequest[]   (story requests declined, replaced, removed or aborted for good)

// apps/daemon/src/pictures/camera.ts
export interface StoryInput {
  readonly appUrl: AppUrl; readonly route: string; readonly steps: readonly StoryStep[];
  readonly areaRoutes: readonly string[]; readonly viewport: ScreenViewport; readonly theme: ScreenTheme;
  readonly storageState: StorageState | null; readonly devUi: DevUiHandOff | null; readonly fixedTime?: Date;
  /** A replay keeps frames; a rehearsal keeps none. */
  readonly frames: boolean;
  /** The outbound scan: true when the text must not leave the Mac. */
  readonly flagged: (text: string) => boolean;
  readonly signal: AbortSignal;
}
export interface StoryFrame { readonly png: Uint8Array; readonly caption: string }
// `landed` is a kept route or null, never a path off the page areas
export interface StoryPlay {
  readonly ok: boolean;
  readonly steps: readonly StoryStepResult[];
  /** A replay that played every step: the result frame first, then one per step. Else empty. */
  readonly frames: readonly StoryFrame[];
  readonly why: StoryFailure | null;
  /** The start page landed elsewhere (a sign-in page): the service signs in once more. */
  readonly elsewhere: boolean;
  readonly cameraFailed: boolean;
}
// PageCamera gains
playStory(input: StoryInput): Promise<StoryPlay>;

// apps/daemon/src/pictures/story-frames.ts (pure)
export const GIF_WIDTH = 800; export const GIF_HEIGHT = 500; export const GIF_MAX_BYTES = 3_000_000;
export const STEP_FRAME_MS = 1_400; export const RESULT_FRAME_MS = 2_200; export const ZOOM_PAD = 24;
export interface Box { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export function zoomWindow(target: Box | null, viewport: ScreenViewport): Box;
export function outlineHtml(target: Box): string;
export function captionBarHtml(input: { readonly n: number | null; readonly of: number;
  readonly caption: string; readonly window: Box }): string;
export function stepGif(frames: readonly DecodedPicture[]): Uint8Array;   // result frame first, loops

// apps/daemon/src/mcp/report-pages.ts
export function judgeStories(input: { readonly stories: readonly PageStory[]; readonly accepted: readonly string[];
  readonly areaRoutes: readonly string[]; readonly flagged: (text: string) => boolean }):
  { readonly kept: { readonly route: string; readonly steps: readonly StoryStep[] }[]; readonly refused: StoryAnswer[] };

// apps/daemon/src/pictures/pictures.ts: Pictures gains
rehearse(reportId: TaskPageReportId, waitMs: number): Promise<StoryAnswer>;
takeStoryNotes(workstreamId: WorkstreamId): string[];

// apps/daemon/src/pictures/picture-files.ts
export function writePicture(dataDir: string, bytes: Uint8Array,
  format?: PictureFormat): { sha256: string; storedPath: string };
export const picturePath: (dataDir: string, sha256: string, format?: PictureFormat) => string;

// apps/daemon/src/pictures/kept-route.ts
/** The kept route a page's URL is on, when it is on `appUrl`'s origin and a page area; null otherwise. */
export function landedRoute(appUrl: AppUrl, url: string, areaRoutes: readonly string[]): string | null;

// apps/daemon/src/delivery/pr-pictures.ts: PlannedComposite gains  readonly format: PictureFormat
// PagePicturePair.verdict widens to PictureVerdict (a GIF can stand for a same or unsettled route);
// picturePlan(pages: readonly PageScreens[]): PagePicturePair[] keeps its signature
// PictureNotes gains  readonly stepsFailed: readonly { title: string; route: string; step: number | null; why: string }[]
```

## States and events

Milestone 2's table (spec §2.5) stands. This extends spec §4.2's.

| State | Event | Outcome |
| --- | --- | --- |
| Story reported | Browser free | Rehearsal runs; the tool answers each step's result when done within 25 s |
| Story reported | A load or a draw holds the browser | Queued behind befores, ahead of afters and turn pictures; past 25 s the tool answers `queued`, the result rides in the lane's next tool answer |
| Story reported | Browser fetching | Queued and held, as befores are; answers `queued` |
| Story reported | Browser refused, no app address, a local copy's task | Not queued; answers `not_rehearsed` with why (a local copy: "replayed when the copy ships") |
| Story or replay asked | Queue closed, browser refused, the pass holding (abandoning) | Declined by the queue and named in `CaptureStep.dropped`; the rehearsal answers `not_rehearsed`, the replay's waiter ends and the verdict is kept with `StoryFailure.BrowserOff` or `Stopped` |
| Story reported | Separate copy's task | Queued; its copy app starts (up to 120 s), so it answers `rehearsing` and carries the result |
| Rehearsal queued | A second story for the same route | The newer story replaces the queued request (one rehearsal for the newest story) |
| Queued or rehearsing | Sign-off of the pass page | Dropped, as turn pictures are |
| Rehearsal carried (tool answered `queued`/`rehearsing`) | Its run never reports (dropped later, superseded) | The lane's next tool answer says once: "The story for /x was not rehearsed; it is replayed when the task is done." |
| Rehearsing | A second story for the same route | The running one finishes and is discarded (`keepStoryRehearsal` false); the newer one queues |
| Queued or rehearsing | Turn ends (any ending), session ends, turn starts, take-out, app address change, pass abandoning, pass copy dropped | Dropped or aborted, nothing kept; the story stays unrehearsed; a waiting tool call answers `not_rehearsed` with why |
| Rehearsing or replaying | A before is asked | The story run is aborted and queued again right behind the before; nothing of the aborted run is kept or answered |
| Rehearsing | Daemon restart | The story stays unrehearsed; the replay at done still runs it |
| After capture kept, a route has a story | Verdict made | One replay request for the task (every story route); the verdict is not kept yet; `outlook` says `wait`; `onAfterCapture` holds |
| Replaying | Every step plays and the GIF is at most 3 MB | GIF kept as the route's composite in the verdict's one write; route `steps.shown`; destinations post it whatever the route's verdict |
| Replaying | A step fails, lands off a page area, or the scan flags it; or the GIF is over 3 MB | Milestone 2's image for the route (or its raw pair or after), plus "Steps on /x: step 3 failed: …" |
| Replaying | A new after of the same task ends | The newest after and its stories win: the older replay is aborted (`Superseded`) and its compose keeps nothing; a new replay is queued |
| Replaying | `composeAndKeep`'s abort (a stop) | The replay waiter ends at once; nothing is kept |
| Replaying | Stop, shutdown, daemon restart | Nothing kept; start-up's catch-up asks the after again, which replays again |
| Replaying | App address change, take-out, pass copy dropped | Replay ends unplayed: the verdict is kept with "the replay was stopped" |
| Replay queued | Browser refused | Dropped: the verdict is kept with `StoryFailure.BrowserOff` |
| Verdict made | A story route has no after picture | Not replayed (no verdict route, so no `afterId` to key a GIF row on); logged with `StoryFailure.NoAfter`; posts nothing, as a route with no after does today |
| Verdict kept | A reopened task's new after | A new replay with the route's newest story |

## Tracks

- **Track A (own pull request, lands first):** task 1, on its own branch `fix/pictures-live-noise` from `origin/main`
  in its own worktree; it reads this index and its card from `feat/pictures-steps`.
- **Track B (milestone 3, branch `feat/pictures-steps`):** tasks 2 → 3 → 4 → 5 → 6 → 7 → 8 → 9 → 10, one implementer
  per card. Track B merges `main` after track A lands, before task 10.

## Tasks

| # | Card | Size | Tests it adds |
| --- | --- | --- | --- |
| 1 | `task-1.md` Live data and clock text are not a change | Feature, Core review | one pure table (`live-text.test.ts`); extends the live composite case |
| 2 | `task-2.md` Spec amendment and decision records | Docs | none |
| 3 | `task-3.md` Story contracts and stores | Core | none |
| 4 | `task-4.md` Step frames, the GIF and the landing rule (pure) | Core | one pure table each: `story-frames.test.ts`, `kept-route.test.ts` (`landedRoute`) |
| 5 | `task-5.md` The story player | Core | one case in `browser.live.test.ts` |
| 6 | `task-6.md` Stories on the capture queue | Core | one table case in `capture-queue.test.ts` |
| 7 | `task-7.md` Rehearsal through `report_pages` | Core | one pure table (`report-pages.test.ts`, the story judge) |
| 8 | `task-8.md` Replay at done, kept with the verdict | Core | none (task 9's wiring case runs it) |
| 9 | `task-9.md` Destinations post the GIF | Feature (inside Core) | extends `pass-pr.test.ts`'s Slack picture case |
| 10 | `task-10.md` Merge `main`, renumber migrations, one real story end to end, notes, pull request | Core | none |

## Doc changes (named in their cards)

- Spec §4.1 (writes decided), §4.2 (option B), §4.3 (settled), §9 (800 px), Builder's cut row 3 (Needed), and the root
  `AGENTS.md` sentence on regenerating the baseline (stale since `v0.1.0`): task 2.
- a new decision file in `docs/architecture/decisions/`, named `2026-12-01-a-verdict-sets-aside-live-text` (with `.md`) (amends
  `decisions/2026-11-30-destinations-post-a-tasks-stored-picture-verdict.md`): task 1.
- a new decision file in `docs/architecture/decisions/`, named `2026-12-01-a-lanes-story-is-replayed-in-the-dev-app-and-posted-as-a-step-gif` (with `.md`)
  (amends `decisions/2026-11-10-task-pictures-come-from-a-pinned-chromium-and-stay-on-the-mac.md` and
  `decisions/2026-12-01-a-changed-page-is-posted-as-one-composite-drawn-by-the-pictures-browser.md`): task 2.
- `apps/daemon/src/pictures/AGENTS.md` (tasks 1, 4-8; task 1 documents `data-10db-live` as how a project marks a live region), `apps/daemon/src/mcp/AGENTS.md` (task 7),
  `apps/daemon/AGENTS.md` (task 9), `docs/architecture/db-storage.md` (tasks 1, 3), `report_pages`'s description in
  `mcp/tools.ts` (task 7).
