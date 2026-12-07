# 10db leaves a Codex lane's tool deferral to Codex

- **Date:** 2026-12-06

## Decision

A Codex lane is offered the same 10db tools as a Claude lane. 10db sets no `enabled_tools` or
`disabled_tools` on its own server entry, and `laneTools` does not vary by provider.

## Why

Codex ignores the `_meta` key that defers a tool in Claude Code, but it does not need it. Codex 0.174.0, the
release 10db pins, sends no MCP tool schema in a session's first request when its catalog lists the model:
every 10db tool waits to be looked up, by `tool_search` or, for a Code Mode model, in `ALL_TOOLS`. The
ChatGPT plan already has the saving.

A smaller set would take tools from those lanes and save nothing. A tool left out of a session can't be
loaded later, and a brief, a nudge or a guard refusal can name any of them
(`decisions/2026-11-30-a-session-keeps-a-tool-a-card-or-an-approved-call-can-run.md`).

A model Codex's catalog does not list (a DeepSeek or Qwen model on OpenRouter) gets every tool in full. That
lane works as before and lacks the saving; a follow-up task covers it.

The measurement is under "Each provider" in `~/Agents/notes/10db/research/2026-11-29-lane-starting-context.md`.
