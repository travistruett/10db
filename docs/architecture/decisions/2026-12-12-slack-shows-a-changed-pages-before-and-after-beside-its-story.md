# Slack shows a changed page's before and after beside its story, drawn so both can be read

- **Date:** 2026-12-12
- **Amends:** `decisions/2026-12-02-slack-posts-one-clean-after-or-the-story.md`,
  `decisions/2026-12-12-slack-does-not-post-an-unchanged-page-as-the-change.md`,
  `decisions/2026-12-01-a-changed-page-is-posted-as-one-composite-drawn-by-the-pictures-browser.md` and
  `decisions/2026-12-01-a-lanes-story-is-replayed-in-the-dev-app-and-posted-as-a-step-gif.md`
- **Amended by:** `decisions/2026-12-12-a-story-proves-the-screen-that-changed.md`, for a route with no before

## Decision

Slack's task post and pass post show, per route of a page's verdict:

- `changed`: its before and after, as the composites made of it, else the two pictures titled Before and After. A
  replayed story's GIF is posted beside them, not in their place.
- no before (`after_only`): its story's GIF, else its one readiness-checked after, and the post says "After only:
  `route`" with why.
- `same`, `unsettled` or an app that was not ready: its story's GIF only, else the line that says which it was.

A page with no verdict yet posts nothing. A task taken before verdicts existed posts each route's before and after
where they differ. A route with no after never posts its before alone.

A message still carries at most three files. Every route's before and after takes a place before any GIF does, in
route order, and a pair of pictures takes two places or none, also when one of them cannot be read. The post names
what was left out.

A route's PNG composites are now stored beside its GIF (`task_picture_composites`, one row per after and format).
The pull request and Linear still post a replayed route's GIF alone.

The composite draws a crop or a whole page taller than a screen as the rows round its changes, each with room above
and below, one shared width of at least 720 px (a page up to 960 px wide keeps its whole width) and a divider between
rows. A screen is the viewport's height, 1,100 px at most. Rows are taken from the top while they fit in one screen,
and a single change taller than that is cut; the image then says "More changes further down the page are not shown".
A crop or rows ending within 960 px of the page's left edge start at that edge, so the labels that name a control are
not cut. The two panels stand side by side only when the part shown is taller than wide and both fit in 1,200 px;
otherwise the before is over the after. The pull request and Linear post this same image. The case where the changes
cover most of the page is as before.

The readiness rules of the 2026-12-02 record and the unchanged-page rule of the 2026-12-12 record hold. Nothing here
calls a model, so it is the same on every provider.

## Why

The builder asked for a before and an after in Slack, with the GIF when there is one. A lone after does not show
what changed, and a story's GIF shows how to use the page, not how it looked before. At Slack's preview width, two
whole long pages side by side are too small to read.

Turned down: posting the raw pair by default (a small change is hidden, and it takes two of three places); drawing
the comparison at post time (delivery has no pictures browser); one viewport-high window on a long page (it drops
changed controls); showing every row of a long page (changes spread down it shrink the image to about a third). The
costs: a comparison and a GIF use two of the three places, changes further down a long page than one screen of rows
are only mentioned, and when the changes sit at one edge of a wide page the far side of the page is not shown.
