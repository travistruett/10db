# Codex plan reviewers run as sessions 10db starts

- **Date:** 2026-11-30
- **Amends:** `decisions/2026-11-19-plan-becomes-part-of-sessions.md`, where it takes `report_finding` only from a
  `tendb-*` reviewer subagent: a reviewer session 10db started for a plan reports too. Its other choices stand.

## Decision

- **On an account whose sessions run no subagents (Codex), each Plan reviewer is a session 10db starts**, never
  the session that wrote the plan. Plan review starts a scope and an engineering reviewer; Check for Questions
  starts one fresh rehearsal session per task, one after another; Design review starts a design reviewer.
  Claude keeps its `tendb-*` subagents; the press asks the launch's capabilities (`subagents`) which path runs.
- **One conversation per plan and lens**, owned as `ConversationOwnerKind.Reviewer` with the owner id
  `<shapeId>:<slot>`. It is 10db's errand, as the Linear reporter's is: the explore engine's `busy()` and warm
  cap leave it out. Its session runs on the plan's account, model and effort, in Plan's read-only sandbox,
  with no project or builder MCP server, no web, no resume and no digest. Its first message is the brief: the
  efforts it reads with their specs and rows, or the one task a rehearsal reads.
- **The daemon stamps the lens.** The reviewer session's MCP tools are `report_finding` alone, and the handler
  looks up the session's live run (in memory): it overwrites `reviewer` with the run's lens, refuses an effort
  or design task outside the run, and for a rehearsal writes the run's effort, task and hash whatever the call
  names. A session with no live run reports nothing.
- **The plan's own session never calls `report_finding`**, on any account. The Review-turn exception that let a
  Codex session report during its own review, stamped from the turn, is gone, with `review-turn.ts` and
  `ShapeEvent.promptInSession` (kept optional in the schema so stored rows still parse, never written).
- **A missing spec is written first.** A Codex Plan review on an effort with no spec queues one turn in the
  plan's session that only calls `write_spec`, and starts the reviewers when that turn ends complete.
- **A run is bounded.** It ends at its turn's end, when its conversation leaves a turn any other way, or after
  15 minutes; a daemon restart ends it, and the builder presses Review again.

## Why

- The acceptance bar is that a reviewer is not the session that wrote the plan. A session grading its own plan
  in its own turn is the weakest review there is, and the stamp then came from the turn, not from who reported.
- **Turned down: Codex's own subagents** (`CollabAgentTool.spawnAgent` in the app-server protocol). A Codex
  subagent shares its parent's MCP token, so the daemon cannot tell a reviewer's call from the plan session's,
  and a Codex hook cannot rewrite a call's input, so the stamp cannot be set the way Claude's PreToolUse sets it.
  A session 10db starts has its own token, and its conversation row names the plan and the lens, so the stamp
  comes from who is calling.
- **Turned down: one session for every lens.** One conversation per lens keeps each reviewer's context to its
  lens and lets the lenses run side by side, as Claude's subagents do.
- **Turned down: a reviewer with the session's full profile.** A reviewer only reads and reports; the builder's
  servers and the web add reach without adding review, and a read-only sandbox needs no card.
- Provider parity: the same three reviews run on every account, each by a reviewer that is not the plan's
  session. The Codex budget is the same shape as Claude's subagents': two sessions per Plan review and one per
  rehearsed task.
