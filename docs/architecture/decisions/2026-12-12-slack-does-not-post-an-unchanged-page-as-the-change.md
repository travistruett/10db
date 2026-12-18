# Slack does not post an unchanged page as the change

- **Date:** 2026-12-12
- **Amends:** `decisions/2026-12-02-slack-posts-one-clean-after-or-the-story.md`
- **Amended by:** `decisions/2026-12-12-slack-shows-a-changed-pages-before-and-after-beside-its-story.md`, for posting a `changed` route's before and after
- **Amended by:** `decisions/2026-12-12-a-story-proves-the-screen-that-changed.md`, for a route with no before

## Decision

For a finished task outside a pass, a route whose verdict is `same` and has no story GIF attaches no picture in
Slack. The post says "Looked the same: `route`" and does not say that no story was recorded for it. When the post
attaches no picture at all and a route looked the same, it also says "The change was not pictured".

A replayed story's GIF still stands for its route, and `changed` and `after_only` routes post their one after as
before.

## Why

A task changed what happens after a merge is accepted. No story was reported, so the pages of its area were
pictured, both looked exactly as before, and Slack posted the two as the change. An unchanged page is no
evidence of a change.
