# More answer fields nobody reads are removed, so the protocol is bumped to 23

- **Date:** 2026-12-25
- **Amends:** `decisions/2026-11-02-the-shape-view.md`, for the token count, which the view no longer sends

## Decision

`PROTOCOL_VERSION` goes from 22 to 23. The daemon stops sending these answer fields, which no client reads:

- **Goals:** `ungrouped`, the group for tasks with no goal, on `GoalDigestDto` and `GoalListDto`; the cancelled
  tasks in `GoalProgress`; the run, task, agent, model and effort of `DigestWorkingNow`; the assignee of
  `DigestWaitingOn`.
- **Plan:** `models` and `tokens` on `ShapeViewDto`; `proposing` and `waitingForUpdate` on `ShapeTurnDto`; twelve
  fields of `ShapeFindingDto`; the spec text on `ShapeCeremonyDto`; a rehearsal's `hash` and task count; a
  converted row's `questionId`; and what `ShapeFileDto` said besides `id`, `name` and `size`.
- **Workbench:** a pass preview's overlay, `since` and `turns`; the gate log path and the reviewed commit on
  `PassChecksView`; `failingChecks` on `PassPullRequestView`; `droppedShared` on `PassAbandonedDto`; and the task,
  pass, kept commit and left files on `TakeOutResultDto`. A page's sign-off answers `202 {}`.
- **Design checks:** `projectId`, `shapeId`, `taskId`, `attachmentId` and `designMdPath` on `DesignCheckDto`, and
  `taskId` on `TaskDesignCheckDto`.
- **Apps and accounts:** `measured` and `fits` on what starting an app is expected to take; `totalBytes` on
  `AppResourcesDto`; `signedIn` on `TaskPreviewOpenDto` and `PreviewSignInDto`; the provider, key source, token
  source and `subscription` on `AccountIdentityDto`.
- **The rest:** `tasksFiled` on `ChatDto`; `culprits` on `StatusLine`; `namedBy` on `AreaProposal`; and everything
  on `TaskSessionDto` but the task, its title and the chat it came from.

Two inputs go with them: `propose` takes no `riskTags`, the earlier name of `kinds`, and the Linear reporter has no
`upload_linear_picture` tool, since the daemon sends the picture itself.

The stored rows and columns stay.

## Why

An audit read every caller (the desktop, the agent skill, the harness plugin, the MCP tools and the briefings) and
found none for these. Some cost a query on every read: the group for tasks with no goal took two.

`packages/contracts/AGENTS.md` makes removing a field a protocol change. Several of these objects are strict, so a
window built against 22 could not open an app through this daemon; the handshake asks for the matching build
instead.
