# Task 5: the story player

**Size:** Core (agent steps drive a signed-in browser that can write).

## Files

- `apps/daemon/src/pictures/camera.ts`: `StoryInput`, `StoryFrame`, `StoryPlay`, `PageCamera.playStory`;
  `refusedCamera` answers `{ ok: false, steps: [], frames: [], why: StoryFailure.BrowserOff, elsewhere: false,
  cameraFailed: true }`.
- `apps/daemon/src/pictures/playwright-camera.ts`: `playStory` opens a context exactly as `shoot` does (`inContext`
  with the same reach, viewport, device scale 1, colour scheme, reduced motion, storage state; `setFixedTime` before
  the load), loads the story's start route (`routeUrl(appUrl, route)`, the `devUi` hand-off as `shoot` does), takes
  `shotOutcome`: anything but `clean` ends the story with `StoryFailure.NotLoaded` (an `elsewhere` outcome is also
  flagged on `StoryPlay` as `elsewhere: true`, so the service can sign in once more, as `capture` does).
  Confirm `page.screencast.showOverlay`'s type in the pinned `playwright-core`'s `types/types.d.ts` (1.65.0, around
  lines 18795-18960) before using it; the research rendered stills with it on this pin. Then `settle` (5 s) and hands the page to `runSteps`.
  `DeadlineError` and `BrowserStuckError` map to `cameraFailed` as `shoot` maps them.
- `apps/daemon/src/pictures/story-player.ts` (new; the fourth file allowed to touch `playwright-core`, named so in
  `apps/daemon/src/pictures/AGENTS.md`): `runSteps(page, input, clock)`. Per step, under one deadline of 20 s for the
  steps (`STORY_DEADLINE_MS`) and 5 s an action (`STEP_TIMEOUT_MS`):
  1. The target as a locator: `getByRole(role, { name, exact: true })`, `getByLabel(label, { exact: true })`,
     `getByText(text, { exact: true })`, `getByTestId(testId)`. It must match exactly one element (`count()`): none
     is `StoryFailure.NoMatch`, more is `StoryFailure.ManyMatched`. No CSS, no `>>`, no other engine.
  2. Act: `click()`, `fill(value)`, `selectOption(value)`, `press(key)` (on the target, else `page.keyboard`),
     `waitFor({ state: 'visible' })`, or for `goto` the route through `keptRoute(areaRoutes, route)` (null: refused)
     and the same load as the start.
  3. Settle up to 3 s (`settle` with no ready selector); a page still busy is not a failure.
  4. Landed: `landedRoute(appUrl, page.url(), areaRoutes)`; null ends the story here, this step not ok,
     `StoryFailure.LandedOff`, `landed: null` (the off-area path is never kept).
  5. Scan: `flagged(caption)`, `flagged(value)` and `flagged(await page.locator('body').ariaSnapshot())`; a flagged
     one ends the story, this step not ok, `StoryFailure.Flagged` (never the text itself).
  6. A replay (`frames: true`) only, after it landed: the target's box (`scrollIntoViewIfNeeded`, `boundingBox()`,
     viewport coordinates; null for `press` with no target and `goto`) measured now, after the step, so the zoom moves
     only once the page has changed; `zoomWindow`; `showOverlay(outlineHtml(box))` when a box, and
     `showOverlay(captionBarHtml({ n, of, caption, window }))`; `page.screenshot({ type: 'png', clip: window,
     animations: 'disabled', caret: 'hide', scale: 'css' })`; dispose both overlays.
  After the last step of a replay, the result frame: the last step's window, its outline, the caption bar with `n`
  null ("Result"), placed first in `frames`. A story that ends early answers `ok: false` and no frames.
  Every step result carries `landed` (a kept route) or a `why` that is a `StoryFailure` value: an action past its 5 s
  is `TimedOut`, the story's 20 s deadline `TimedOut`, a failed `goto` load `NotLoaded`. **No `why` ever carries an
  error's message, a target string, a value or page text**; a thrown error is mapped to its kind and its message is
  only logged (masked as `sign-in-output.ts` masks). The steps not reached are absent.
- `apps/daemon/test/fake-camera.ts`: `playStory` answers a scripted `StoryPlay` (default: every step ok, two 800x500
  PNG frames for a replay).
- `apps/daemon/src/pictures/AGENTS.md`: the player bullet (the steps above in three sentences, the four-file rule).

## Interfaces

Implements `StoryInput`, `StoryFrame`, `StoryPlay` (plus `readonly elsewhere: boolean`), `playStory(input: StoryInput): Promise<StoryPlay>`. Calls
`landedRoute(appUrl: AppUrl, url: string, areaRoutes: readonly string[]): string | null`,
`keptRoute(areaRoutes: readonly string[], route: string): string | null`,
`zoomWindow(target: Box | null, viewport: ScreenViewport): Box`, `outlineHtml(target: Box): string`,
`captionBarHtml(input: { readonly n: number | null; readonly of: number; readonly caption: string; readonly window: Box }): string`.

## States handled

"Replaying | A step fails, lands off a page area, or the scan flags it" (answers why); "Rehearsing or replaying |
A before is asked" (the abort signal ends it at once, nothing answered).

## Tests

One case in `apps/daemon/src/pictures/browser.live.test.ts` (Mac only, `TENDB_LIVE_BROWSER=1`; the fake camera
bypasses Playwright): on the file's fixture app, a two-step story (fill a field, click a button that changes the text)
replays to three frames, each 800 wide; a step whose caption is `<img src="/caption-probe">` leaves the fixture
server with no request for `/caption-probe` (markup would have fetched it); a `click` that navigates to a path that is
not a page area ends the story with `StoryFailure.LandedOff` and no path. Value card: `protects=a story acts, lands only on page areas,
and draws captions as text; fails_when=a step escapes the page areas or a caption renders as markup; why_new=core:
the pictures browser's integrity; no_claim=CI (Mac only)`.

## Spec

§4.1 "The story and its limits"; §4.2 "Rehearsal and replay"; §7 "Hard limits".
