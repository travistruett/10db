# complete_step states its summary cap where agents read it

- **Date:** 2026-11-30

## Decision

`complete_step`'s summary stays capped at `MAX_STEP_SUMMARY` (8,000 characters,
`packages/contracts/src/steps.ts`). The cap is now stated in the text a session reads:

- the summary field's description (`packages/contracts/src/mcp-tools.ts`), which gives the cap in
  characters, about 1,000 words, and says a longer summary is refused;
- the tool's description (`TOOL_DESCRIPTIONS.complete_step`, `apps/daemon/src/mcp/tools.ts`);
- the Planner persona (`packages/harness/plugin/personas/planner.md`), which asks for about 1,000
  words and no pasted code.

Both texts interpolate `MAX_STEP_SUMMARY`, so the number can't drift from the check.

## Why

- Over 639 lane sessions from 2026-11-27 to 11-30, `complete_step` refused 98 calls for summary
  length, 96 of them from Planners, in 52 of 78 Planner sessions. The median refused summary was about
  9.1k characters. Each refusal rewrites the whole plan at output prices: about 9% of Planner cost.
- The generated JSON schema already carried `maxLength: 8000`, and Planners still overran it. Models
  read descriptions, not schema limits, and count words better than characters, so the limit is
  given in both.
- The cap is not raised. The plan becomes the implementer's brief, and repo rules call for a one-page
  Feature plan and per-task cards for Core work. The same cap bounds review notes and step results, and
  plans drift up to whatever the cap is.

## Provider parity

Claude and Codex sessions read the same MCP server's schema and tool descriptions; nothing differs by
provider.

## If it isn't enough

If more than 1 in 10 Planner sessions is still refused, the next step is a refusal message that gives
the actual length and the overage, so a retry trims rather than rewrites.
