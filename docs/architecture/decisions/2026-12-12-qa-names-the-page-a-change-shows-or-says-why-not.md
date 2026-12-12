# QA names the page a change shows, or says why not

- **Date:** 2026-12-12

## Decision

A QA step's approval through `complete_step` is refused, on every account kind, when all of these hold:

- the task is not a Workbench pass page's;
- the project has an app address and a page area with a route;
- 10db pictures the task's pages (it runs in Your folder or a local copy, or the project's start command runs
  in copies);
- no page report of this run, from its implement or QA step, has a story;
- the task changed a file a page could show (`isUnshownFile` is false for it);
- the call has no `noPageStory`.

The refusal names both ways on: call `report_pages` with a route and a story, or call `complete_step` again with
`noPageStory`, at most 300 characters saying why no story can show the change. The reason is appended to the
step's summary as `No page story: <reason>`. A rejection is not held, and a run that git can't list the changed
files of is let through. The check is `needsPageStory` (`apps/daemon/src/mcp/page-story.ts`).

The QA persona and the QA brief ask for the story with or without a browser, for a change in backend or shared
code too.

## Why

A QA step on a change to what a merge does finished without calling `report_pages`. No flow was named, so no
story was replayed, and the pictures fell back to pages the change did not touch. Nothing refused it: the
persona asked for the call only when the step had a browser, and let a flow that could not reach the change go
unnamed with no reason given.

The check is in the daemon, so Claude and Codex lanes meet the same one. It can't stall a run, since the reason
always gets the approval through, and the reason is where the builder reads the step. A check of the pages the
task names was turned down: a backend change on a task naming no page area would pass it.
