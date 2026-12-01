# Pictures that show the change: a task's post shows what changed, or says it looks the same

**Size.** Milestones 1 and 2 are Feature, with the readiness rule and the classification reviewed as Core because
they decide what leaves the Mac. Milestone 3 is Core: agent-written steps drive a signed-in browser. Milestone 4 is
Core and proposed as later.

**Status: draft for the builder's cut.** Research: `docs/architecture/research/2026-11-30-pictures-that-show-the-change-research.md`.

## Brief

**What changes for you and your partners.** Today a task's Slack post carries a before and an after of every page
its areas name, whether or not the task changed that page, taken the moment the page fires `load`. On the one project
that posts, 35% of posts were identical pairs and at least a quarter showed a loading spinner. After this:

- A page is pictured only when the task changed something a browser can show there, and only once the page has
  finished loading. A shot still loading after the wait is never posted.
- A page whose before and after look the same is named in one line ("Looked the same: /accounts"), not pictured.
- A page that changed is one image: Before over After, cropped to what changed, the change outlined, under a
  one-line caption written from the page's text ("Button New is now Create Invoice").
- A change you only see after a click or two (milestone 3) arrives as a short GIF of captioned steps, its first frame
  the result, so it still reads with animation off.
- Slack, the Linear comment and the PR all get the same image.

**What it buys.** The three complaints end at their source: identical pairs (a compare gate), spinners (a readiness
rule), and "what am I looking at?" (crop, outline, caption, steps). Milestone 1 alone stops the posts that make the
system look broken.

**What it costs.** No model call from 10db, so every provider behaves the same. Milestones 1-2 add two pure-JS
libraries (pixelmatch, pngjs), about 0.1-0.3 s per capture and 0.15 CPU-second per pair at post time, off the
critical path. Milestone 3 adds one pure-JS GIF encoder and about 1-3 s of browser time per replayed story. No
ffmpeg, no video codec, no AGPL code.

**What could go wrong, and how we'd know.**
- *A real change judged "looked the same".* The page is still named, and each decision is logged with its pixel and
  text counts, so a miss is visible and the threshold tunable.
- *Data that drifted between before and after outlined as a change.* Reduced by taking the before back to back with
  the after where the old code still runs, and by ignoring what moved by itself while the shot settled.
- *Fewer pictures than before.* Intended: a task with no visible change posts its text line only.

**Calls you might disagree with.**
1. "Looked the same" is said in the post rather than staying silent; silence reads as broken too.
2. A GIF of captioned stills, not video: crisper, a tenth of the size, and it renders in Slack, GitHub and Linear.
   Full motion is milestone 4, marked later.
3. Detection uses a full-page capture, so a change below the fold is found; the posted image is cropped from it.
4. Which pages to picture follows the files the task changed, with the routes the agent reported. A task whose areas
   name a page it never touched gets no picture of it.

**What you need to decide.** The cut table at the end (milestones 1-2 needed, 3 needed after two hand checks in
Slack and Linear, 4 later). Separately, your Ampsio dev app's /accounts has shown only its spinner on every capture
since 2026-11-30 11:54: that looks like the app or its API stuck, apart from 10db.

---

## 1. What is built today

`apps/daemon/src/pictures/AGENTS.md` describes the pipeline; the research's §1 gives the defects with file and line.
In short: routes come from the task's declared areas and `report_pages`, never from its change (`picture-routes.ts`);
readiness is `load`, then up to 5 s each of network idle and fonts, failures swallowed (`playwright-camera.ts`);
`shotOutcome` calls a spinner clean; `picturePlan` and `postTask` pair the first before with the last after and never
compare them.

## 2. Milestone 1: stop the bad posts (Feature, Core review of §2.1 and §2.3)

### 2.1 Readiness

A shot waits, each step bounded, with one overall deadline per shot (15 s for an after, the before's existing 20 s
launch budget unchanged):

1. `load`, then fonts, as today; network idle stays a bounded hint only.
2. No busy marker visible: `[aria-busy="true"]`, `[role="progressbar"]`, and a short list of common skeleton and loader
   selectors (Mantine, MUI, Ant, Chakra, shadcn `[data-slot="skeleton"]`, Tailwind `animate-pulse`/`animate-spin`).
   The list is one pure table with its own test.
3. No infinite animation running in view (`document.getAnimations()`, `iterations === Infinity`, `playState ===
   'running'`, its target intersecting the viewport), evaluated by 10db's own fixed function, never page-supplied code.
4. An optional per-project **ready selector** (Settings › App Preview), for an app the heuristics misread.
5. Two consecutive screenshots equal.

The shot records `settled: boolean` and, when not, the reason (`busy marker`, `animation`, `ready selector missing`,
`still changing`). An unsettled after is retried once at the back of the queue; an unsettled picture is never posted
or paired, and the post says why in words ("/accounts was still loading after 15 s").

### 2.2 Which pages: follow the change

`takesPictures` and `pictureRoutes` keep their inputs and gain one: the files the task's own commits changed. A page
area is pictured only when a changed file matches its globs (`project.areas[].globs`) or the agent reported its route
through `report_pages`. With no file list (a task that kept no commit), only reported routes are pictured. The plan
names where the file list comes from for each workspace mode (Your folder, a local copy, a separate copy, a pass);
10db does not store one today.

### 2.3 The compare gate

At post time, per route, in the post's viewport and theme:

- **Same hash**: "Looked the same", no picture.
- Otherwise decode both and run pixelmatch 8.0.0 (threshold 0.1, anti-aliasing ignored, `ignoreMask` from the pixels
  that differed between the after's own stability shots), cluster the mask on a 16 px grid, drop clusters under 10
  pixels. No cluster left and no text difference (§3.2): "Looked the same".
- Anything left: **changed**, pictured.

Each decision is logged with its counts (pixels, clusters, text lines). The text line for a task with nothing
pictured already exists (`slack-picture-text.ts`, the `skipped` path); it gains the "Looked the same" and "still
loading" lines.

### 2.4 Tests

Per `.claude/rules/testing.md`: the busy-marker table and the cluster rule are pure tables (one test each); the
compare gate gets one test on real PNG pairs through the post's wiring; the escaped bug (identical pairs posted)
gets its regression test on that rung. The Slack flow in e2e is extended, not added.

## 3. Milestone 2: show the change (Feature)

### 3.1 One image per changed page

- Captures add a full-page PNG beside the viewport one, capped at 8,000 px high (viewport only past the cap, or for a
  page with an infinite list), and an `ariaSnapshot` text. Both are kept as today's pictures are, by content hash.
- Detection runs on the full-page pair. The crop is the union of clusters padded 48 px, at least 480x270; clusters far
  apart keep the full view with each outlined.
- The image is composed by the pictures browser through `PageCamera.drawHtml` (JavaScript off, no reach), from the two
  PNGs as `data:` URLs: Before over After (side by side when the crop is tall), a label strip on each, the changed area
  outlined. No image library.

### 3.2 A caption from the text

The two aria snapshots are diffed line by line; the first one or two changed lines become the caption, worded by a pure
function ("Button New is now Create Invoice", "New: Heading Billing"). A text change with no pixel cluster still
counts as a change.

### 3.3 One image everywhere, grouped

The same change in several viewports or themes of the matrix is posted once ("same in dark and at 768"). Slack (with
`alt_txt` and a title per file), the Linear `ended` comment and the PR's side branch all get the composite. At most 4
images a post; the rest are counted.

## 4. Milestone 3: steps the lane shows (Core)

### 4.1 The story

`report_pages` gains optional steps per route: an ordered list of at most 12 actions (`click`, `fill`, `select`,
`press`, `goto` a path on the app's origin, `wait for`), each naming its target only by role and name, label, text or
test id, with a caption of at most 80 characters and values capped at 200. zod checks it at the MCP boundary. A raw
selector, a script, or a URL off the app's origin is refused with the reason.

### 4.2 Rehearsal and replay

10db rehearses a story as soon as it is reported, in the pictures browser behind the app-origin proxy, signed in as a
capture is, and answers the tool call with each step's result (and, where the lane-screenshot rule allows, the final
frame), so the lane fixes a story that fails. At done it replays the story on the after's app: one still per step
with the caption drawn by `page.screencast.showOverlay` and the acted-on element outlined, assembled into a GIF by
gifenc 1.0.3 (MIT), result first, about 1.4 s a frame, at most 960 px wide and 3 MB. Two replays a task at most. A
story is replayed on the before's app only where the old code still runs (a copy task's shared app).

### 4.3 Hand checks before the format is fixed

Three uploads by hand settle the research's UNKNOWNs: a 1 MB GIF in the builder's Slack (does it autoplay, at what size
does it need a click), four images in one message (layout, the "+N" collapse), and a GIF in a Linear comment (does it
animate).

## 5. Milestone 4: full motion (Core, proposed later)

The same story recorded with `page.screencast` (`onFrame`, frames dropped to 12 fps, idle cut), cursor and action
titles from `showActions`, encoded by sharp 0.35.6 (Apache-2.0; its libvips is LGPL-3.0-or-later, shipped as a
replaceable dylib with its notice). MP4 only through an ffmpeg already on the builder's Mac; 10db ships none. It
amends the 2026-11-10 decision's "no trace, video or HAR is ever started".

## 6. Provider parity

No milestone makes a model call from 10db. A Claude plan, Claude through Bedrock or an API key, and a ChatGPT/Codex
plan behave the same: capture, detection, composition and encoding run on the Mac. Milestone 3's story is written by
the lane's own session through `report_pages`, which Claude Code and Codex lanes both have; a lane that never adds
steps gets milestone 2's post. A rehearsal's frame goes to the lane's model only where
`decisions/2026-11-24-lane-screenshots-go-to-the-lanes-model.md` already allows it; elsewhere the lane gets the step
results as text.

## 7. Hard limits

Nothing new leaves the Mac: the destinations and the pictures that may reach them are the ones
`decisions/2026-11-23-a-projects-pictures-can-go-to-its-slack-channel.md` and the Linear and PR decisions allow, and
milestones 1-2 send fewer and smaller images. Milestone 3's replay writes only to the project's dev app, through the
dev login's fictional user (`apps/daemon/src/pictures/AGENTS.md`, the sign-in contract), with the step limits of §4.1
as the guard; that is the Core review's main question.

## 8. Decisions this needs

- Amends `decisions/2026-11-10-task-pictures-come-from-a-pinned-chromium-and-stay-on-the-mac.md`: a full-page capture
  is kept beside the viewport one (milestone 2); a story replay is a capture kind (milestone 3); recording (milestone 4
  only).
- Amends `decisions/2026-11-23-a-projects-pictures-can-go-to-its-slack-channel.md`: a post carries the pictures that
  show a change, not every before and after.

## 9. Load and caps

Measured costs are in the research's §7. Detection, composition and encoding run in the post step, which is already
detached and never delays or fails what it reports. A replay is one more kind on the one capture queue, behind
befores. Caps: 12 steps and 20 s a story, two replays a task, GIFs at most 960 px and 3 MB, at most 4 images a post.

## Builder's cut

| # | Milestone | Size | Proposed | Why |
| --- | --- | --- | --- | --- |
| 1 | Stop the bad posts: readiness, follow the change, compare gate, words for what isn't pictured | Feature (Core review of readiness and the gate) | **Needed** | Ends identical pairs, spinners and pictures of untouched pages |
| 2 | Show the change: full-page detection, cropped and outlined Before/After, caption, grouping, same image everywhere | Feature | **Needed** | Answers "what changed?" for every static change |
| 3 | Steps the lane shows: stories in `report_pages`, rehearsal, step GIF | Core | **Needed, after the three hand checks** | The only way to show a change behind a click |
| 4 | Full motion: recorded video, MP4 where the Mac has ffmpeg | Core | **Later** | Most cost for the least added understanding; revisit if partners still ask after step GIFs |
