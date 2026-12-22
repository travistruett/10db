# A replay shows the control before it is pressed, never ends on a spinner, and outlives a failed retry

- **Date:** 2026-12-21
- **Amends:** `decisions/2026-12-01-a-lanes-story-is-replayed-in-the-dev-app-and-posted-as-a-step-gif.md`, for when
  a frame is drawn and where its caption sits
- **Amends:** `decisions/2026-12-02-slack-posts-one-clean-after-or-the-story.md`, for how often a page that is not
  ready is said

## Decision

- A click's or a press's frame is drawn before it acts, with its control outlined. Every other step's is drawn once
  the page has settled.
- A caption is a strip below the picture, drawn on a blank page of its own, never over the app's page.
- A story's clock starts at the page's fixed time and runs. A still keeps the fixed time.
- A step target matches visible elements only.
- A page that says it is loading gets 8 s to finish. A story that ends on one fails with `StillLoading` and posts
  no GIF.
- An after that failed to load is asked for once more at once, and so is a story that could not be played. When a
  later try of the same run on the same code can't play a story, the GIF an earlier try verified stays, unless the
  outbound scan is what stopped it.
- While a task's page is not ready, a retry that shows and says what the last post did is not posted.

## Why

- A frame drawn after its click showed the page the click led to, so the first and last frames matched and the
  control was never seen. A caption over the page hid bottom bars and was cut at a phone's width.
- With a frozen clock a debounced search never fired, so its story timed out however often it was replayed.
- One failed request, or one failed retry of a second page, was final: it dropped a route without a word or
  deleted a GIF already verified. Each retry of a page that never settled posted the same GIF again.

Turned down: retrying a story until it plays, since a step that names the wrong control fails every time and holds
the one browser; and posting the last frame reached, since a spinner is not the change.
