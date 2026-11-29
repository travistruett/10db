# Lanes start without the tools and skills they cannot use

- **Date:** 2026-11-29

## Decision

A Claude lane's session leaves out, through the SDK's `disallowedTools`, the built-ins named by
`laneRefusedTools` (`apps/daemon/src/permissions/lane-refused-tools.ts`):

- on every step: EnterPlanMode, ExitPlanMode, Workflow, SendMessage, ListAgents;
- while the project's Web switch is off: WebSearch, WebFetch;
- on a read-only step: Edit, Write, MultiEdit, NotebookEdit.

ToolSearch, Skill, Agent, Bash, Read, Grep, Glob, Monitor and the Task tools are never left out. The list is
a denylist, so a built-in a later Claude Code adds still reaches lanes; `guard/reviewed-tools.ts` makes each
bump review it.

Every lane's inline settings also carry `includeGitInstructions: false` and `disableBundledSkills: true`.
Codex lanes are unchanged: Codex reads none of these options.

## Why

- Each refused tool's schema is sent on every call, and the lane could not use it anyway: the guard or the
  broker already refuses or asks about each one (a lane that waits on plan approval is a bug; Workflow,
  SendMessage and ListAgents always ask; web calls go to the broker while Web is off; a read-only step
  changes no file). Leaving them out brings that refusal forward to the start and saves the schema.
- Bundled skills cost about 2.2k tokens a call, and of 124 Skill calls in 237 lane sessions none used one.
  Leaving them out is a restriction Claude Code doesn't have, taken because it costs every call and buys
  nothing a lane uses. The builder's own skills and plugins still come along.
- Lanes commit only through 10db's `commit` tool, so Claude Code's commit and PR guidance in Bash's
  description is never followed. With a custom system prompt the git-status snapshot is already gone, so
  this saves the guidance alone.
- An allowlist (the SDK's `tools` option) was turned down: a new Claude Code tool would stay out of lanes
  until someone added it. It is the fallback only if a disallowed name is shown to keep its schema loaded,
  built from a pinned built-in list beside `CLAUDE_TOOLS_REVIEWED` minus the refused names.
- Leaving out ToolSearch was turned down: without it every MCP tool loads up front.
- NotebookEdit on edit steps stays: refusing it only where a repository has no notebooks needs a new git
  read, and a deferred tool costs only its name.
- `apps/daemon/scripts/lane-context.ts` measures each of these and checks that no role used a tool it is now
  refused; the figures are in `docs/architecture/research/2026-11-29-lane-starting-context.md`.
