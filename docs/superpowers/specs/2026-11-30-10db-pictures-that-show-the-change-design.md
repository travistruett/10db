# Pictures that show the change: a task's post shows what changed, or says it looks the same

**Size.** Milestones 1 and 2 are Feature, with the readiness rule and the verdict reviewed as Core because they
decide what leaves the Mac. Milestone 3 is Core: agent-written steps drive a signed-in browser. Milestone 4 is Core
and proposed as later.

**Status: cut by the builder (2026-11-30): milestones 1 and 2 run now; 4 later. Milestone 3 was cut in on 2026-12-01 (option B of the GIF research, §4.2).** Round 1 (Fable 5.2) found five blocking findings, answered here (§2.3 and
§2.5 a verdict every destination reads and its states, §2.4 a lone after, §3.1 pages of different heights, §4.1 the
story's limits); round 2 (Fable 5.2) found two, also answered (§4.1 every step must land on a page-area route and the
scan reads text; §2.1 the page's date is fixed, its timers still run). Research: `docs/architecture/research/2026-11-30-pictures-that-show-the-change-research.md`.

## Brief

**What changes for you and your partners.** Today a task's Slack post carries a before and an after of every page
its areas name, whether or not the task changed that page, taken the moment the page fires `load`. On the one project
that posts, 35% of posts were identical pairs and at least a quarter showed a loading spinner. After this:

- A page is pictured only when the task changed something a browser can show there, and only once it has finished
  loading. A shot still loading after the wait is never sent anywhere.
- A page whose before and after look the same is named in one line ("Looked the same: /accounts"), not pictured.
- A page that changed is one image: Before over After, cropped to what changed, the change outlined, under a
  one-line caption written from the page's text ("Button New is now Create Invoice").
- A change you only see after a click or two (milestone 3) arrives as a short GIF of captioned steps, its first frame
  the result, so it still reads with animation off.
- Slack, the Linear comment and the PR get the same verdict and the same image, whether or not Slack is on.

**What it buys.** The three complaints end at their source: identical pairs (a compare gate), spinners (a readiness
rule), and "what am I looking at?" (crop, outline, caption, steps). Milestone 1 alone stops the posts that make the
system look broken.

**What it costs.** No model call from 10db, so every provider gets the same pictures. Milestones 1-2 add two pure-JS
libraries (pixelmatch, pngjs), about 0.1-0.3 s per capture and 0.15 CPU-second per pair, once per task when its after
is taken. Milestone 3 adds one pure-JS GIF encoder and about 1-3 s of browser time per replayed story. No ffmpeg, no
video codec, no AGPL code.

**What could go wrong, and how we'd know.**
- *A real change judged "looked the same".* The page is still named, and each verdict is logged with its pixel and
  text counts, so a miss is visible and the threshold tunable.
- *Data that drifted between before and after outlined as a change.* Reduced by fixing the page's date, masking
  what moved by itself while the shot settled, and taking the before back to back with the after where the old code
  still runs.
- *A page that never settles* (a live dot, a usage meter) reads "still loading" on every post; the line names the
  ready selector setting that fixes it.
- *Fewer pictures than before.* Intended: a task with no visible change posts its text line only.

**Calls you might disagree with.**
1. "Looked the same" is said in the post rather than staying silent; silence reads as broken too.
2. A GIF of captioned stills, not video: crisper, a tenth of the size, and it renders in Slack, GitHub and Linear.
3. Detection uses a full-page capture, so a change below the fold is found; the posted image is cropped from it.
4. Which pages to picture follows the files the task changed, with the routes the agent reported.
5. An after with no before (common on Codex lanes, see §2.4) is posted alone, labelled "After only", rather than
   dropped.

**What you need to decide.**
1. **The cut** (the table at the end): decided, milestones 1 and 2 now, 3 and 4 later.
2. **For milestone 3, one call (§4.1):** may a lane's story click and type in the shared dev app, signed in as the
   dev login's fictional user? Decided yes (2026-12-01), limited to page-area routes. The dev login contract already
   keeps that to the dev database, so it touches no hard limit. The alternative, replaying only in a copy's own app,
   would leave Your-folder tasks without step GIFs.

Separately, your Ampsio dev app's /accounts has shown only its spinner on every capture since 2026-11-30 11:54:
that looks like the app or its API stuck, apart from 10db.

---

## 1. What is built today

`apps/daemon/src/pictures/AGENTS.md` describes the pipeline; the research's §1 gives the defects with file and line.
Routes come from the task's declared areas and `report_pages`, never from its change (`picture-routes.ts`); readiness
is `load`, then up to 5 s each of network idle and fonts, failures swallowed (`playwright-camera.ts`); `shotOutcome`
calls a spinner clean; `picturePlan` (`delivery/pr-pictures.ts`), which Slack, Linear and the PR all call over
`task_screens` rows, pairs the first before with the last after and never compares them.

## 2. Milestone 1: stop the bad posts (Feature, Core review of §2.1 and §2.3)

### 2.1 Readiness

A shot waits, each step bounded, under one deadline per shot (15 s for an after; a before keeps the launch's 20 s
budget across all its routes, so a before that runs out is dropped, as today):

1. `load`, then fonts, as today; network idle stays a bounded hint only. The page's date is fixed
   (`page.clock.setFixedTime`) before the app's scripts run, so relative times don't drift between before and after;
   timers still run, so a page that loads through them still settles.
2. No busy marker visible: `[aria-busy="true"]`, an indeterminate `[role="progressbar"]` (no `aria-valuenow`), and a
   short list of common skeleton and loader selectors (Mantine, MUI, Ant, Chakra, shadcn `[data-slot="skeleton"]`,
   Tailwind `animate-pulse`/`animate-spin`).
3. No infinite animation running in view (`document.getAnimations()`, `iterations === Infinity`, `playState ===
   'running'`, its target intersecting the viewport), evaluated by 10db's own fixed function, never page-supplied code.
4. An optional per-project **ready selector** (Settings › App Preview). When it is set it replaces steps 2 and 3: the
   project has said what "ready" looks like. It is one slice across contracts, the database, the daemon and the
   setting.
5. Two consecutive screenshots equal. The pixels that differed between earlier unequal shots are kept as the shot's
   **motion mask** (§2.3).

The shot records `settled` and, when not, its reason (`busy marker`, `animation`, `ready selector missing`, `still
changing`). An unsettled shot is stored, so the retry and the post can see it, but is never paired or sent.

### 2.2 Which pages: follow the change

`takesPictures` and `pictureRoutes` gain one input: the files the task changed, from `delivery/run-commits.ts`
(`runCommits` and `filesOfRanges` for committed work, `ownChangedPaths` for the uncommitted work of a Your-folder
task), handed to the pictures module as a dependency since it imports nothing of delivery. A page area is pictured only
when a changed file matches its globs or the agent reported its route through `report_pages`. With no file list,
only reported routes are pictured. `report_pages` is accepted wherever `takesPictures` can be true (today it refuses
local-copy and copy-app tasks, which do take pictures).

### 2.3 The verdict, made once

When a task's after capture ends, 10db computes a **verdict per route** in the post's viewport and theme and stores it
with the task's pictures. Slack, the Linear `ended` comment, the PR's pictures and a pass's posts all read the stored
verdict; none pairs rows itself any more, and `Pictures.outlook` answers `wait` until the verdict exists. A project
with Slack off gets the same gate in Linear and the PR.

- **Same hash**: `same`.
- Otherwise decode both and run pixelmatch 8.0.0 (threshold 0.1, anti-aliasing ignored, `ignoreMask` = the union of
  the two shots' motion masks), cluster the mask on a 16 px grid, drop clusters under 10 pixels. No cluster and no
  text difference (§3.2, milestone 2): `same`.
- Anything left: `changed`.
- An after with no settled before: `after_only` (§2.4). An unsettled after after its retry: `unsettled`, with the reason.

Live text (a count, a date, a greeting, a declared live region) is set aside from both the pixels and the words
(`decisions/2026-12-01-a-verdict-sets-aside-live-text.md`).

Each verdict is logged with its counts. The text for a task with nothing pictured already exists
(`slack-picture-text.ts`, the `skipped` path); it gains "Looked the same: …", "After only: …" and "… was still loading
after 15 s (set a ready selector in Settings › App Preview)".

### 2.4 An after with no before

Afters without a usable before are common: the before rule drops a before once a Codex session of the task has
started (Codex reports a call only after it ran), a reported route never gets a before (`askBefore` passes none), the
launch budget can run out, and an unsettled before is not used. Such a route's verdict is `after_only`: the after is
posted alone, labelled "After only", with why in one line ("no before: the task started writing first"). A copy
task's before may be taken at done from the shared app, which still runs the old code until the copy lands; that is
the back-to-back pair, and it is no longer refused for a copy task whose before was dropped. For a separate copy the
after comes from the copy's own app, which may hold its own data, so its pair can show data drift; a local copy's pair
is from one app.

### 2.5 States of an after, its retry and the post

| State | Event | Outcome |
| --- | --- | --- |
| After asked | Capture settles | Verdict computed and stored; destinations post |
| After asked | Capture ends unsettled | Shot stored as unsettled; one retry queued at the back; `outlook` stays `wait`; nothing posts |
| Retry queued | Retry settles | Verdict from the retry's shot; destinations post once |
| Retry queued | Retry ends unsettled | Verdict `unsettled`; destinations post the text line |
| Retry queued | Stop, app address change, daemon restart | Start-up's catch-up finds an after with no verdict and asks the retry again within the hour, as today |
| Verdict stored | A copy task's duplicate after ask | Ignored, as a copy task keeps one after |
| Verdict stored | A reopened task's new after | A new verdict, keyed to the newest after |
| Any | The verdict can't be computed (a file gone, a decode error) | `unsettled` or `after_only` with the reason, so no destination waits for good |
| Any | Pass closing or abandoning | Afters wait as today; the verdict follows the after |

`onAfterCapture` fires on the verdict, not on the first capture, so one task posts once.

### 2.6 Tests

Per `.claude/rules/testing.md`: the pure "is this page busy" rule and the cluster rule are tables with one test each
(not the selector list itself); the escaped bug (identical pairs posted) gets one regression test of the verdict on
real PNG pairs through the post's wiring; readiness gets a case in `browser.live.test.ts` (it runs on a Mac, not in CI,
because the fake camera bypasses `playwright-camera.ts`); the e2e flow that runs the Slack post is extended, not added.

## 3. Milestone 2: show the change (Feature)

### 3.1 One image per changed page

- Captures add a full-page PNG beside the viewport one (capped at 8,000 px high) and an `ariaSnapshot` text. Each is
  stored as a picture is today, under a new row kind so `removeUnnamed` and `prune.ts` know them; migrations are
  generated last, as the repo requires.
- Pages of different heights (a row or a message added): the shorter image is padded to the taller and the padding
  counts as changed. When the clusters cover most of the page (an insertion near the top shifts everything below), the
  crop falls back to the viewport pair, anchored on the first changed line of the text diff.
- Otherwise the crop is the union of clusters padded 48 px, at least 480x270. Clusters far apart: the full view,
  scaled to fit, each outlined.
- The image is composed by the pictures browser through `PageCamera.drawHtml` (JavaScript off, no reach) from the two
  PNGs as `data:` URLs, which its CSP allows: Before over After (side by side when the crop is tall), a label strip on
  each, the change outlined. A composite larger than one draw (3840x2400) is scaled down to fit. It is stored as the
  route's composite row, which every destination reads. The plan measures a draw with multi-megabyte `data:` URLs
  first, and runs it behind befores on the one browser slot.
- Known limit: an app that scrolls an inner container (a 100vh shell) has a full page equal to its viewport, so a
  change below its fold is not found.

### 3.2 A caption from the text

The two aria snapshots are diffed line by line; the first one or two changed lines become the caption, worded by a pure
function ("Button New is now Create Invoice", "New: Heading Billing"), at most 120 characters and passed through the
outbound scan. A text change with no pixel cluster still counts as a change.

### 3.3 One image everywhere, grouped

The same change in several viewports or themes of the matrix is posted once ("same in dark and at 768"). Slack (with
`alt_txt` and a title per file), the Linear `ended` comment, the PR's side branch and a pass's posts all get the
composite. At most 4 images a post in Linear and the PR and 3 in Slack; the rest are counted.

## 4. Milestone 3: steps the lane shows (Core)

### 4.1 The story and its limits

`report_pages` gains optional steps per route: at most 12 actions (`click`, `fill`, `select`, `press`, `wait for`,
`goto`), each naming its target only by role and name, label, text or test id, with a caption of at most 80 characters
and values capped at 200. zod checks it at the MCP boundary; `task_page_reports` gains the story (a migration).

- **Where a story may go.** It starts on, and `goto` may only reach, a route `keptRoute` accepts: a page area's route.
  `report-pages.ts` already refuses agent-named paths because the browser loads them signed in; a story keeps that rule.
- **What leaves the Mac.** Captions, `fill` values and each step's aria snapshot text pass through the outbound scan
  (`scanOutbound`, which reads text) before a GIF is made; a step the scan flags ends the story there, its still dropped.
- **Where a step may land.** After every step the page's path must be one `keptRoute` accepts; a `click` or `press`
  that lands anywhere else ends the story there, that step's still dropped.
- **Writes.** A story may click and type in the app it replays on, signed in as the dev login's fictional user, which
  the dev login contract limits to the dev database (`apps/daemon/src/pictures/AGENTS.md`, the sign-in contract): no
  hard limit is crossed. The builder decided this on 2026-12-01: yes, page-area routes only.
- **Repeatable.** A story must be safe to run twice (a rehearsal and a replay).
- **Ends on the change.** The GIF's first frame, labeled the result, is the story's last page, so a story ends on
  what the task changed. When no steps can reach it (a file upload, data the dev login lacks), the lane names the route
  with no story: a story that stops short makes an unchanged page read as the change.

### 4.2 Rehearsal and replay

10db rehearses a story when it is reported, in the pictures browser behind the app-origin proxy, signed in as a
capture is, and answers the tool call with each step's result, in text only (its final frame is not sent to the lane's
model), so the lane fixes a story that fails. Each newly reported story gets one rehearsal; the final replay at done is
separate and counted on its own. A rehearsal and a replay give way to a before: a run that is loading when a before is
asked is stopped and runs again right behind it.

The replay is option B of the GIF research. Each step's still is clipped to the element the step acted on: its box
padded 24 px, at least 800x500 at 16:10, grown to hold a bigger element, kept inside the window (the whole window when
the window is under 800x500), then scaled to at most 800 px wide. The zoom moves only once a step has landed. The result
frame comes first, captioned "Result", and the GIF loops, so a client with animation off still shows the result. Each
frame has a numbered caption bar under the picture ("2/3 Type ...") drawn with `page.screencast.showOverlay`, the
acted-on element outlined; `showChapter` is not used. gifenc 1.0.3 (MIT) assembles it: about 1.4 s a step frame and
2.2 s for the result, at most 3 MB. A failed step's reason is a fixed sentence per kind of failure, never an error
message or page or target text. A route with a replayed story posts the GIF in place of its before/after image, whatever
its verdict. A replay that fails at done falls back to milestone 2's image with one line saying which step failed.

Per workspace mode: a Your-folder task and a pass rehearse and replay on the shared app; a local copy's task rehearses
nothing (the shared app runs old code until the copy ships) and replays at SHIPPED; a separate copy's task rehearses
and replays in its copy's own app (`runCopyApp`, up to 120 s, so its rehearsal answers "rehearsing" at once and
reports the result in the lane's next tool answer, as the lane browser's notes do, rather than inside this tool call, which keeps Codex's tool-call timeout out of
it).

| State | Event | Outcome |
| --- | --- | --- |
| Story reported | Browser free | Rehearsal runs; the tool answers each step's result |
| Story reported | Browser busy or fetching | Queued behind befores; the tool answers "queued", the result rides in the lane's next tool answer |
| Rehearsing | A second `report_pages` for the same route | The newer story replaces the queued one; a running rehearsal finishes and is discarded |
| Rehearsing | Turn ends, stop, app address change, pass closing | Rehearsal aborted, nothing kept; the story stays, unrehearsed |
| Rehearsing | Daemon restart | Story stays, unrehearsed; the replay at done still runs it |
| Task done | Replay succeeds | GIF stored as the route's composite; destinations post |
| Task done | Replay fails | Milestone 2's image, plus "step 3 failed: …" |
| Story reported | A load or a draw holds the browser | Queued behind befores, ahead of afters and turn pictures; past 25 s the tool answers `queued`, the result rides in the lane's next tool answer |
| Story reported | Browser refused, no app address, a local copy's task | Not queued; answers `not_rehearsed` with why |
| Rehearsal carried | Its run never reports | The lane's next tool answer says once that the story was not rehearsed and is replayed when the task is done |
| Rehearsing or replaying | A before is asked | The run is aborted and queued again right behind the before; nothing of it is kept |
| After capture kept, a route has a story | Verdict made | One replay request for the task; the verdict is kept when it ends |
| Replaying | Every step plays and the GIF is at most 3 MB | GIF kept as the route's composite in the verdict's one write; destinations post it whatever the route's verdict |
| Replaying | A step fails, lands off a page area, or the scan flags it; or the GIF is over 3 MB | Milestone 2's image for the route, plus "Steps on /x: step 3 failed: ..." |
| Replaying | A new after of the same task ends | The newest after and its stories win: the older replay is aborted and keeps nothing |
| Replaying | Stop, shutdown, daemon restart | Nothing kept; start-up's catch-up asks the after again, which replays again |
| Verdict made | A story route has no after picture | Not replayed; posts nothing, as a route with no after does today |

### 4.3 Hand checks (settled)

Settled 2026-12-01. In Slack, GIFs of 1-9 MB autoplay inline at about 246x154 px; a message shows at most 3 image
tiles, the third becoming "+N" from 4 images; video gets a player but no autoplay; animated WebP is static, so it is not
used. In Linear, GIFs and WebP animate inline and MP4 gets a player. Slack therefore posts at most 3 images.

## 5. Milestone 4: full motion (Core, proposed later)

The same story recorded with `page.screencast` (`onFrame`, frames dropped to 12 fps, idle cut), cursor and action
titles from `showActions`, encoded by sharp 0.35.6 (Apache-2.0; its libvips is LGPL-3.0-or-later, shipped as a
replaceable dylib with its notice). MP4 only through an ffmpeg already on the builder's Mac; 10db ships none. It
amends the 2026-11-10 decision's "no trace, video or HAR is ever started".

## 6. Provider parity

No milestone makes a model call from 10db: capture, verdict, composition and encoding run on the Mac for a Claude
plan, Claude through Bedrock or an API key, and a ChatGPT/Codex plan alike. What differs is the before: a Codex lane
reports a call only after it ran, so its task's before is dropped more often, and more of its routes post as "After
only" (§2.4). A copy task gets a back-to-back before at done on every provider. Milestone 3's story is written by the
lane's own session through `report_pages`, which Claude Code and Codex lanes both have; a separate copy's rehearsal
reports in the lane's next tool answer so Codex's tool-call timeout doesn't bind. A rehearsal's frame goes to the lane's model
only where `decisions/2026-11-24-lane-screenshots-go-to-the-lanes-model.md` already allows it; elsewhere the lane gets
the step results as text. A lane that never adds steps gets milestone 2's post.

## 7. Hard limits

Milestones 1-2 send fewer and smaller images to the destinations 10db already posts to, so nothing new leaves the Mac.
Milestone 3 keeps a story to page-area routes, passes everything it sends through the outbound scan, and writes only
through the dev login's fictional user to the dev database (§4.1).

## 8. Decisions this needs

- Amends `decisions/2026-11-10-task-pictures-come-from-a-pinned-chromium-and-stay-on-the-mac.md`: a full-page capture
  and an aria snapshot are kept beside the viewport shot (milestone 2); a story replay is a capture kind (milestone 3);
  recording (milestone 4 only).
- Amends `decisions/2026-11-23-a-projects-pictures-can-go-to-its-slack-channel.md`,
  `decisions/2026-11-12-a-pass-pull-request-can-show-before-and-after-pictures.md` and
  `decisions/2026-11-25-the-daemon-uploads-a-tasks-pictures-to-linear-and-says-why-it-has-none.md`: each posts the
  stored verdict and composite, not every before and after.
- Milestone 3: a story may write to the dev app through the dev login (the builder's call in the brief).

## 9. Load and caps

Measured costs are in the research's §7. The verdict and the composite are made once, when the after ends, on the
capture queue's thread of work but off any task's launch; Slack, Linear and the PR read them. A replay is one more kind
on the one capture queue, behind befores. Caps: 12 steps and 20 s a story, one rehearsal per reported story and one
replay at done, GIFs at most 800 px and 3 MB, at most 4 images a post in Linear and the PR and 3 in Slack.

## Builder's cut

| # | Milestone | Size | Proposed | Why |
| --- | --- | --- | --- | --- |
| 1 | Stop the bad posts: readiness, follow the change, one stored verdict for every destination, words for what isn't pictured | Feature (Core review of readiness and the verdict) | **Needed** | Ends identical pairs, spinners and pictures of untouched pages, in Slack, Linear and the PR |
| 2 | Show the change: full-page detection, cropped and outlined Before/After, caption, grouping | Feature | **Needed** | Answers "what changed?" for every static change |
| 3 | Steps the lane shows: stories in `report_pages`, rehearsal, step GIF | Core | **Needed** (2026-12-01): the hand checks and the call on writes are settled | The only way to show a change behind a click |
| 4 | Full motion: recorded video, MP4 where the Mac has ffmpeg | Core | **Later** | Most cost for the least added understanding; revisit if partners still ask after step GIFs |
