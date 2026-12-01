# Pictures that show the change: research

Research for `docs/superpowers/specs/2026-11-30-10db-pictures-that-show-the-change-design.md`. Two passes on
2026-11-30: a diagnosis of the pictures 10db posts today (Sonnet 5.5, code and the builder's database read-only),
and a survey of detection, readiness, motion, formats and destinations (Fable 5.2, measured on an Apple M2 Pro
with the repo's `playwright-core` 1.65.0 and Chrome for Testing's headless shell, at 1440x900 against a synthetic
page on loopback; real apps are heavier, so the timings are floors). Facts are marked **VERIFIED** (a source, a
file and line, or a measurement) or **UNKNOWN**. The detection thresholds come from one synthetic page and need
tuning on real pairs.

## 1. What 10db posts today, and why it reads as broken

- **VERIFIED** Which tasks get pictures: `takesPictures` and `pictureRoutes` (`apps/daemon/src/pictures/picture-routes.ts`)
  take every page-role area in the task's _declared_ `areas` that has a loadable route, plus the routes the agent
  reported with `report_pages`, times the project's viewports and themes. Nothing looks at what the task changed.
- **VERIFIED** Readiness (`apps/daemon/src/pictures/playwright-camera.ts`): `goto` with `waitUntil: 'load'`, then
  `networkidle` capped at 5 s, then `document.fonts` loaded capped at 5 s, both failures swallowed, then a
  viewport-only screenshot with `animations: 'disabled'`. `shotOutcome` judges only redirects, overlays and 5xx,
  so a page still loading is "clean".
- **VERIFIED** `animations: 'disabled'` freezes an infinite animation at its first frame
  (https://playwright.dev/docs/api/class-pageassertions), so two shots of a spinner are byte-identical and "two equal
  shots" alone cannot detect loading.
- **VERIFIED** Nothing compares a before with its after: `picturePlan` (`apps/daemon/src/delivery/pr-pictures.ts`) and
  `postTask` (`apps/daemon/src/delivery/slack-picture-post.ts`) pair the first before and the last after per route, in
  one viewport and theme, up to 10 files.
- **VERIFIED** Pictures are stored by content hash (`<data dir>/screens/<2 hex>/<sha256>.png`), so an identical pair
  already shares one file name.
- **Measured on the one project that posts to Slack, 2026-11-27 to 2026-12-01.** Of 17 posted tasks with a before and
  an after, 6 (35%) were byte-identical on every route and a seventh on one of its two. At least 4 showed a loading
  spinner. Roughly 7-8 of 20 pictured tasks changed no UI, judging by their titles and descriptions; one task's own
  description said it made no change. 10db keeps no list of the files a task changed, so the exact count is
  **UNKNOWN**.
- Every capture of that project's accounts page since 2026-11-30 11:54 shows its spinner (6 of 6), with slow captures
  (3-13 s), which points to that project's dev app or API being stuck, apart from 10db (**UNKNOWN**).

## 2. Detecting that a picture shows a change

| Library                    | Version, licence | Native?                 | Regions?                          | Measured, 1440x900 pair                                  |
| -------------------------- | ---------------- | ----------------------- | --------------------------------- | -------------------------------------------------------- |
| pixelmatch                 | 8.0.0, ISC       | pure JS                 | count and diff mask, `ignoreMask` | 15 ms (2.5 ms identical) plus 39 ms pngjs decode of both |
| odiff-bin                  | 4.5.0, MIT       | Zig binary per platform | one rectangle, `ignoreRegions`    | 23 ms with spawn                                         |
| looks-same                 | 10.0.1, MIT      | JS and WASM             | `diffClusters` rectangles         | 73 ms                                                    |
| Resemble.js                | 5.0.0, MIT       | needs node-canvas       | one bound                         | not run                                                  |
| ssim.js, perceptual hashes | MIT              |                         | score only                        | too coarse for a one-word change                         |

- **VERIFIED** pixelmatch 8 uses HyAB distance; the threshold (0.1) is per-pixel colour distance, not a share of the
  image; anti-aliased pixels are ignored by default (https://github.com/mapbox/pixelmatch/releases/tag/v8.0.0).
- **VERIFIED** Playwright's `toHaveScreenshot` comparator is not public API of `playwright-core`; 10db should not import it.
- A share-of-image test is wrong: one changed word is 0.003% of the picture. In the test, the smallest real change
  (a "12" becoming "17") was a 12x18 px box.
- Ladder, cheapest first: same hash; pixelmatch at 0.1; cluster the mask on a 16 px grid and drop clusters under
  about 10 pixels; ignore pixels that differed between the two stability shots taken at capture time; corroborate
  with a diff of the two `ariaSnapshot` texts (42 ms for both, 3.9 KB each), which also writes the caption
  ("button New is now Create invoice").
- Anti-noise: reduced motion, animations off and fonts awaited are already in place; add a fixed clock
  (`page.clock.pauseAt`, in the pinned types); take the pair back to back where the old code still runs (a copy
  task's shared app), which removes most data drift. Chromatic, Percy and Argos all offer ignore regions by selector.
- Detect on a full-page capture (capped at about 8,000 px) so a change below the fold is found, then crop to the
  union of clusters padded 48 px, at least 480x270. Compose Before over After (side by side when tall), labelled and
  outlined, with `PageCamera.drawHtml` from `data:` URLs: the pictures browser does the crop and drawing, so no image
  library is needed.

## 3. Readiness

- **VERIFIED** Playwright calls `networkidle` "DISCOURAGED" (https://playwright.dev/docs/api/class-frame); Argos does
  not wait on the network and asks apps to mark loading with `aria-busy`
  (https://argos-ci.com/docs/learn/reliability-and-flakiness/flaky-tests/wait-for-loading); `toHaveScreenshot` waits
  for two consecutive equal screenshots (https://playwright.dev/docs/api/class-locatorassertions); Percy's readiness
  gate waits for quiet network, fonts and images, and on timeout captures as is
  (https://www.browserstack.com/docs/percy/stabilize-screenshots/readiness-gate).
- **Measured** `document.getAnimations()` filtered to `iterations === Infinity` and `playState === 'running'` found a
  20 px spinner even under `reducedMotion: 'reduce'`, so it catches spinners no class list knows.
- Proposed order, each bounded: load and fonts; no busy markers visible (`[aria-busy="true"]`, `[role="progressbar"]`,
  common skeleton and loader classes); no running infinite animation in view; an optional project ready selector;
  two consecutive equal screenshots; past the deadline the shot is kept but marked not settled, with the reason.

## 4. Motion

- **VERIFIED** `recordVideo` and `screencast.start({ path })` write VP9 WebM at 25 fps
  (https://github.com/microsoft/playwright/pull/43021). Playwright's ffmpeg is built with only VP9, PNG and WebM and
  cannot make GIF or MP4. The headless shell has no H.264 `VideoEncoder`.
- **VERIFIED** `page.screencast` in 1.65.0 has `onFrame` (JPEG frames, no ffmpeg), `showActions`, `showChapter` and
  `showOverlay`; an overlay shows in an ordinary screenshot, so a caption bar can be drawn by the browser on step stills.
- **Measured** `onFrame` gave about 60 frames a second (32.7 MB of JPEG for 6 s); frames must be dropped to 10-15 fps.

| Encoder       | Licence                                             | Verdict                                                                 |
| ------------- | --------------------------------------------------- | ----------------------------------------------------------------------- |
| gifski 1.34.0 | AGPL-3.0-or-later                                   | do not ship                                                             |
| FFmpeg        | LGPL-2.1-or-later, GPL with libx264                 | not in early phases (18-item LGPL checklist; H.264 patents **UNKNOWN**) |
| gifenc 1.0.3  | MIT, pure JS                                        | good for a handful of stills                                            |
| sharp 0.35.6  | Apache-2.0, libvips LGPL-3.0-or-later, 19 MB native | the one native option worth it, only for full motion                    |

- Formats: GIF renders as an image in Slack, GitHub and (as an uploaded image) Linear; MP4 is smallest but needs an
  encoder 10db lacks; animated WebP is tiny but Slack's image block takes png, jpg, jpeg and gif only; skip APNG.

## 5. Destinations

- **Slack.** VERIFIED: `files.upload` was sunset on 2025-11-12; the flow is `files.getUploadURLExternal` (with
  `alt_txt` up to 1,000 characters) and `files.completeUploadExternal` (file titles; `blocks` ignored when
  `initial_comment` is set); images preview inline under 25,000 px a side and 45 MP; GIFs animate per a user
  preference, so a GIF's meaning must survive being paused; a video block cannot point at an uploaded Slack file.
  UNKNOWN: the size past which a GIF needs a click; whether an uploaded MP4 gets an inline player; how several
  images lay out and when they collapse to "+N".
- **Linear.** VERIFIED: upload through `fileUpload`, a PUT, then markdown (10db does this). UNKNOWN: whether a GIF
  animates inline in a comment, and size limits.
- **GitHub.** VERIFIED: attachments take GIF and MP4/MOV/WebM, 10 MB for images; `gh` now has `--attach` on
  `pr create`, `pr edit` and `pr comment` (https://docs.github.com/en/github-cli/github-cli/attaching-files-with-github-cli),
  which this Mac's gh 2.83.2 lacks. A GIF on 10db's picture side branch by `?raw=true` should render as PNGs do.

## 6. Where a multi-step GIF's steps come from

| Source                                                                                                     | For                                                                                                                                                           | Against                                                                                  |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| A story the lane writes through an MCP tool (route, steps by role, label, text or test id, a caption each) | works on Claude and Codex lanes; the lane knows what it changed; declarative, so zod-checked and replayed in the pictures browser behind the app-origin proxy | the lane must call it; a replay acts on the dev app                                      |
| Recording the lane browser's session                                                                       | no extra work for the lane                                                                                                                                    | wider reach, mistakes and think time on film                                             |
| The lane's e2e test                                                                                        | real coverage                                                                                                                                                 | needs the project's own Playwright outside the pictures sandbox; many projects have none |
| Routes guessed from the diff                                                                               | no agent needed                                                                                                                                               | framework-specific; a hint at best                                                       |

Safety, after `PageCamera.crop`'s precedent: locators only through `getByRole`, `getByLabel`, `getByText` and
`getByTestId`, never a raw selector or an evaluated script; at most 12 steps; values capped; navigation only to paths
on the app's origin; two replays a task (a rehearsal whose result goes back to the lane, and the final).

## 7. Load (measured, 1440x900)

| Artifact                                            | Wall                 | CPU                       | Size               |
| --------------------------------------------------- | -------------------- | ------------------------- | ------------------ |
| Screenshot                                          | 56 ms                | about 0.07 s              | 157 KB             |
| Stability pair                                      | 108 ms               | small                     |                    |
| Two aria snapshots                                  | 42 ms                | small                     | 3.9 KB each        |
| Decode both and pixelmatch                          | 54 ms                | 0.06 s                    |                    |
| 2-frame before/after GIF (pngjs and gifenc)         | 64 ms                | 0.09 s                    | 114 KB             |
| 4 step stills with caption overlay                  | 328 ms               | browser                   |                    |
| 4-step GIF, 1440 wide (gifenc) / 960 wide (sharp)   | 198 / 99 ms          | 0.30 / 0.10 s             | 224 / 104 KB       |
| 6 s screencast, `onFrame`                           | 6.1 s                | 4.2 s browser, 0.6 s node | 32.7 MB of JPEG    |
| GIF of 73 frames, 800 wide: sharp / ffmpeg / gifski | 0.44 / 0.31 / 1.67 s | 0.42 / 0.63 / 3.07 s      | 163 / 291 / 459 KB |
| MP4 libx264 / VideoToolbox, 12 fps                  | 0.32 / 0.50 s        | 1.10 / 0.24 s             | 232 / 789 KB       |

Detection, composition and encoding fit in the Slack post step, which is already detached and never delays what it
reports. A story replay is one more capture kind on the one capture queue, behind befores.

## 8. How comparable tools do it

Percy, Chromatic and Argos show only changes (with a count of the rest), mark and zoom the changed region, group
identical diffs, and stabilise captures before comparing; Chromatic posts nothing to Slack for a build with no change.
Agent tools (Cursor cloud agents, Devin, Replit) attach screenshots or video of the agent testing; CodeRabbit Verify
cuts idle stretches; LittleDemo and PageBolt post an inline GIF that links to a full video. What makes the output
readable, in order of effect: only changes, the region marked, duplicates grouped, captures stable, motion labelled
with its idle time cut. Sources: Percy (https://www.browserstack.com/docs/percy/visual-testing-workflows/view-percy-build-results/diff-highlighter),
Chromatic (https://www.chromatic.com/docs/diff-inspector/), Argos (https://argos-ci.com/docs/learn/review-workflow/review-a-build),
CodeRabbit (https://docs.coderabbit.ai/verify/results), Devin (https://docs.devin.ai/work-with-devin/testing-and-recordings).
