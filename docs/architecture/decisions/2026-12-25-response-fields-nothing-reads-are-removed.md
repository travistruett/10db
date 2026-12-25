# Goal and design-check answers drop the fields nothing reads

- **Date:** 2026-12-25

## Decision

`GoalDigestDto` and `GoalListDto` carry no `ungrouped` group for tasks with no goal. `DesignCheckDto` carries no
`projectId`, `shapeId`, `taskId`, `attachmentId` or `designMdPath`, and `TaskDesignCheckDto` no `taskId`. The
stored columns stay. A removed response field is a protocol change, so `PROTOCOL_VERSION` rises for it.

## Why

No view, skill, harness plugin, MCP tool or briefing read them, and the goals group cost two queries on every
goals read.
