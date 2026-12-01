# Task 2: spec amendment and decision records

**Size:** Docs (Core milestone). Lands on `feat/pictures-steps` before any code.

## Files

- `docs/superpowers/specs/2026-11-30-10db-pictures-that-show-the-change-design.md`:
  - Status line: milestone 3 is cut in (2026-12-01); Builder's cut row 3 becomes **Needed**.
  - Brief, "What you need to decide" item 2: decided yes (2026-12-01).
  - §4.1 "Writes": the builder's call is made: yes, page-area routes only.
  - §4.2: replace "The replay takes one still per step … 960 px wide and 3 MB" with option B: each step's still is
    clipped to the element the step acted on (its box padded 24 px, at least 800x500 at 16:10, grown to hold a bigger
    element, kept inside the window; the whole window when the window is under 800x500), scaled to at most 800 px
    wide; the zoom moves only once a step has landed; the result frame comes first, captioned "Result", and the GIF
    loops; each frame has a numbered caption bar under the picture ("2/3 Type …") drawn with
    `page.screencast.showOverlay`, the acted-on element outlined; no `showChapter`; gifenc 1.0.3 (MIT), about 1.4 s
    a step frame and 2.2 s for the result, at most 3 MB. A replay and a rehearsal give way to a before. A rehearsal
    answers in text only (its final frame is not sent to the lane's model). A failed step's reason is a fixed
    sentence per kind of failure, never an error message or page or target text. A route with a replayed story posts the
    GIF in place of its before/after image, whatever its verdict. Add the rows of the plan's States table that §4.2's
    table lacks.
  - §4.3: settled 2026-12-01: in Slack, GIFs of 1-9 MB autoplay inline at about 246x154 px; a message shows at most
    3 image tiles, the third becoming "+N" from 4 images; video gets a player but no autoplay; animated WebP is
    static. In Linear, GIFs and WebP animate inline and MP4 gets a player. Slack posts at most 3 images.
  - §9: "GIFs at most 960 px" becomes 800 px; "at most 4 images a post" becomes 4 in Linear and the PR, 3 in Slack.
- `AGENTS.md` (root), the Rules bullet on generated files: its sentence "Until the first published release the
  migration baseline is regenerated instead of extended (`packages/db/AGENTS.md`)" is stale since `v0.1.0`
  (`.release-please-manifest.json`). Replace it with: "Migrations are forward-only: a schema change adds a migration
  with `pnpm --filter @10db/db generate` and never regenerates one (`packages/db/AGENTS.md`)."
- a new decision file in `docs/architecture/decisions/`, named `2026-12-01-a-lanes-story-is-replayed-in-the-dev-app-and-posted-as-a-step-gif` (with `.md`)
  (format: `docs/architecture/decisions/README.md`), **Amends**
  `decisions/2026-11-10-task-pictures-come-from-a-pinned-chromium-and-stay-on-the-mac.md` and
  `decisions/2026-12-01-a-changed-page-is-posted-as-one-composite-drawn-by-the-pictures-browser.md`. Decision:
  - A story's rehearsal and replay are capture kinds on the one capture queue, in the pinned browser under the same
    origin guard and proxy; they give way to a before.
  - A story may click and type in the app it replays on, signed in as the dev login's fictional user (the dev login
    contract keeps it to the dev database); only page-area routes; captions, values and each step's aria text pass
    the outbound scan.
  - Agent text reaches the page only as escaped text in 10db's overlay HTML and as `fill`/`select` values; no
    agent-supplied script or selector engine.
  - A step GIF (gifenc 1.0.3, 800 px, 3 MB) is a composite format; it replaces the route's PNG composite.
  - No trace, video or HAR is started (screencast overlays only draw over a screenshot).
  - Why: the research's option B numbers; whole-window frames are unreadable at Slack's 246 px; the builder's call on
    writes; replaying only in a copy's app would leave Your-folder tasks without steps.

## Tests

None.
