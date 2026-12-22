# A lane's story is replayed in the dev app and posted as a step GIF

- **Date:** 2026-12-01
- **Amends:** `decisions/2026-11-10-task-pictures-come-from-a-pinned-chromium-and-stay-on-the-mac.md` and
  `decisions/2026-12-01-a-changed-page-is-posted-as-one-composite-drawn-by-the-pictures-browser.md`
- **Amended by:** `decisions/2026-12-21-a-replay-shows-the-control-before-it-is-pressed-and-outlives-a-failed-retry.md`, for when a frame is drawn and where its caption sits

## Decision

- A story's rehearsal and replay are capture kinds on the one capture queue, in the pinned browser under the same
  origin guard and proxy as any capture. They give way to a before.
- A story may click and type in the app it replays on, signed in as the dev login's fictional user (the dev
  login contract keeps that to the dev database). Only page-area routes: it starts on, and `goto`s to, a route
  `keptRoute` accepts, and a step that lands elsewhere ends the story. Captions, `fill` and `select` values and each
  step's aria text pass the outbound scan.
- Agent text reaches the page only as escaped text in 10db's overlay HTML and as `fill` or `select` values. No
  agent-supplied script or selector engine runs.
- A step GIF (gifenc 1.0.3, at most 800 px wide, at most 3 MB) is a composite format. It replaces the route's PNG
  composite and is posted whatever the route's verdict.
- No trace, video or HAR is started: screencast overlays only draw over a screenshot.

## Why

- The research's option B measured an 800 px zoomed GIF of four frames at 74,923 bytes and 0.79 CPU-seconds, and a
  three-step story replaying in 2.1 s after a 1.7 s page load.
- Whole-window frames are unreadable at Slack's inline size of about 246 px; a frame clipped to the acted-on
  element is not.
- The builder decided that writes in the dev app are acceptable.
- Replaying only in a copy's own app would leave Your-folder tasks without steps.
