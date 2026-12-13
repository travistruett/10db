# A story proves the screen that changed, and a lone after is not proof

- **Date:** 2026-12-12
- **Amends:** `decisions/2026-12-12-qa-names-the-page-a-change-shows-or-says-why-not.md`,
  `decisions/2026-12-12-slack-does-not-post-an-unchanged-page-as-the-change.md`,
  `decisions/2026-12-12-slack-shows-a-changed-pages-before-and-after-beside-its-story.md` and
  `decisions/2026-12-01-a-lanes-story-is-replayed-in-the-dev-app-and-posted-as-a-step-gif.md`

## Decision

A story ends on a `wait_for` naming what shows the change: the control, tab panel or dialog. `report_pages`
refuses one that doesn't. Once the steps are done, in the rehearsal and in the replay, 10db looks for that
element again: on a page area, one visible element, measured. Otherwise the story fails and has no frames. The
GIF's first frame, the focused still, is that state.

Every reported story is replayed. The judge's read of a task's pictures need no longer stops one; it affects
only the before.

A QA step answers for the screen with a story, with `nothingChanged` (nothing on screen differs) or with
`noPageStory` (it differs and no story can show it), never both of the last two. The answer counts only from an
approved QA step that is done. When a story of the run has no passed rehearsal, the approval is refused once a
run; the next call records the verdict. A rehearsal still queued or running is waited for first, so that one
refusal names how it ended; while it is still pending the approval is refused without spending it. A pass's page
and a task in a local copy are not rehearsed, so they are not held.

What the destinations post:

- QA says nothing changed: no picture anywhere. The line says so, and names the routes where 10db's comparison
  differs.
- QA says no story can show it, and none was replayed: the line says QA waived the replay and that the QA step
  summary says why. It does not repeat QA's reason or say the change cannot be shown.
- A finished task's Slack post and Linear comment: a route with no before is pictured only by its replayed
  story's GIF. Without one it is "Not pictured, with no before and no verified replay", with why. This replaces
  the lone readiness-checked after of the 2026-12-12 before-and-after record.
- A replay that failed says which step and why, in the fixed words of `STORY_FAILURE_TEXT`, never page text.

A pull request's Pictures section and a pass's Slack post still show a lone after. The posting rules run in the
daemon and the QA rules in its MCP tools, so Claude and Codex lanes meet the same ones.

## Why

A task that only moved files was posted as "No story was recorded for /accounts" above a generic table. A page
at rest shows neither that something changed nor that QA saw it, and a click that lands anywhere counts as a
passed step, so only a named element that is there at the end proves the state was reached. A tab or dialog is
reached by no load, so a story the judge's need skipped left nothing to show it.

The limits. 10db cannot judge that the element a story waits for is the changed one: a story that waits for
something already on the landing page passes. A rigor with no QA step gets no answer, so nothing says a screen
did not change. A still separate from the GIF's first frame would need a migration.

Turned down: requiring the awaited element to have been absent before the steps (a change to an existing control
is a fair target); a second correction after a QA send-back (the mark is per run, so a story can't loop).
