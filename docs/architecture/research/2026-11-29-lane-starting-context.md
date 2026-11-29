# A lane's starting context, piece by piece

## Brief for the builder

- **What changes for you.** A lane starts with less of 10db's own text. 10db's MCP server now loads 6 of
  its lane tools up front (`get_context`, `complete_step`, `write_handoff`, `commit`, `ask_human`,
  `record_evidence`). The rest are still listed by name, and Claude Code's tool search loads one when a
  lane first calls it. The brief no longer names every left-out path twice: the loaded line gives a
  count, and the note at the end folds the expected ones (duplicate names, 10db's own skill) into one line.
- **What it buys.** About 4.3k fewer tokens on every lane call (est., char/4), or about 22M tokens a day
  at 5,200 calls. Exact numbers come from one run of `measure:lane-context` (below).
- **What could go wrong, and how we'd know.** A lane might not find a deferred tool, or Claude Code
  might ignore the per-tool `_meta` flag. You'd see lanes calling ToolSearch before `request_claim` or
  `propose`, or the script would print fewer than 6 loaded 10db tools. Nothing a lane can do is removed:
  every tool, skill, server and instruction still reaches it.
- **Calls you might disagree with.** Index-mode briefs stay off until their eval runs. The sandbox
  profile's text is Core work, so it has its own follow-up. Your own setup (skills, plugins, servers,
  claude.ai connectors) is measured, not turned off.
- **Needed from you.** One run of the script, on your login. Every token figure in this note is an
  estimate until then. A lane tried the run and its sandbox refused it: a lane can't read 10db's pinned
  Claude Code under `~/Library/Application Support/10db`, your Claude login or `~/.claude/projects`. The
  script runs 10db's pinned Claude Code (or `TENDB_CLAUDE_PATH`), as the live tests do:

  ```sh
  TENDB_LIVE_CLAUDE=1 pnpm --filter @10db/daemon measure:lane-context --usage --write
  ```

  It replaces the table between the markers below with exact counts, and with each of your setup items'
  cost and how often lanes called it in the last 24 hours.

## How the numbers are made

`apps/daemon/scripts/lane-context.ts` runs one-turn SDK queries (`maxTurns: 1`, prompt "Reply with OK.",
`ENABLE_TOOL_SEARCH=true`). Each variant adds one piece to the one before, so a piece's cost is the
difference in the first response's input tokens (input, cache creation and cache read together). After
the first response it also calls `getContextUsage({ detail: 'full' })`, which counts each category, MCP
tool, skill, agent and memory file with the token-count API. That gives exact counts, not character
estimates, and it splits the ~37k that never shows in a transcript.

`ENABLE_TOOL_SEARCH` is the name Claude Code reads: it is in the SDK's bundled CLI (`sdk.mjs`).

A lane runs on the SDK's custom system prompt (`laneOptions` in
`apps/daemon/src/sessions/claude-query-options.ts`), never the `claude_code` preset. So Claude Code's
own share of a lane's start is the floor (its prompt with no tools), plus its built-in tool schemas, plus
the sandbox text it prints from the profile 10db builds. The script measures each of the three.

<!-- lane-context:begin -->

Not measured yet: the figures below are the task's character counts divided by 4. Run the command in the
brief to replace this table with exact counts.

| Piece                                                | Whose                 | Tokens                | Tokens a day (5,200 calls) |
| ---------------------------------------------------- | --------------------- | --------------------- | -------------------------- |
| Claude Code floor, built-in tools, 10db tool schemas | Claude Code, 10db     | 37,000 (est., char/4) | 192M (est.)                |
| Brief (first user prompt)                            | 10db                  | 8,800 (est., char/4)  | 45.8M (est.)               |
| Instructions snapshot (prompt_snapshot)              | builder's setup       | 5,800 (est., char/4)  | 30.2M (est.)               |
| MCP tool names (deferred_tools_delta)                | builder's setup, 10db | 4,900 (est., char/4)  | 25.5M (est.)               |
| Skill listing                                        | builder's setup       | 4,400 (est., char/4)  | 22.9M (est.)               |
| Sandbox instructions                                 | Claude Code           | 2,800 (est., char/4)  | 14.6M (est.)               |
| MCP server instructions                              | builder's setup       | 2,800 (est., char/4)  | 14.6M (est.)               |
| Agent listing                                        | builder's setup       | 1,100 (est., char/4)  | 5.7M (est.)                |

<!-- lane-context:end -->

## Every piece, where it comes from

| Piece (transcript name)     | Source in the code                                                                                                                                                                                                                                      | Whose                                  | Cut here                                         | Before → after (est., char/4) | Saving per call / per day (est.) |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------ | ----------------------------- | -------------------------------- |
| Claude Code's system prompt | the SDK's custom prompt: empty for a lane with no setup (`laneOptions`)                                                                                                                                                                                 | Claude Code                            | none                                             | measured by the floor variant | none                             |
| Built-in tool schemas       | Claude Code; a lane sets no `tools` option, so every built-in loads                                                                                                                                                                                     | Claude Code                            | none                                             | measured                      | none                             |
| `sandbox_instructions`      | Claude Code prints `buildLaneProfile`'s settings: the first 50 entries of each list, then "… and N more". Most of the text is `versionsAccess` in `sandbox/toolchain-reads.ts` (every file of every mise version under each alias) and the npmrc denies | Claude Code, from 10db's profile       | none (Core; follow-up)                           | 2,800 → 2,800                 | none yet                         |
| Harness plugin              | `packages/harness/plugin`: 5 skills, 5 personas, loaded by `resolveHarnessDir()`                                                                                                                                                                        | 10db                                   | none (small, and every lane uses it)             | measured                      | none                             |
| 10db's MCP tool schemas     | `mcp/server.ts` `laneTools`, `TOOL_DESCRIPTIONS` (`mcp/tools.ts`), `PLAN_TOOL_DESCRIPTIONS`, `McpToolInputs` (`packages/contracts/src/mcp-tools.ts`); `buildMcpServers` in `sessions/claude-session.ts` loads the server with `alwaysLoad: true`        | 10db                                   | 6 loaded; the rest list `_meta` alwaysLoad false | ~6,500 → ~2,600               | ~3,900 / ~20M                    |
| `deferred_tools_delta`      | Claude Code lists every deferred MCP tool by name: the builder's servers and connectors, and now 10db's deferred tools                                                                                                                                  | builder's setup, 10db                  | none (10db's names are added, ~100 tokens)       | 4,900 → ~5,000                | −100 / −0.5M                     |
| Brief (first user prompt)   | `buildSessionPrompt` in `briefing/prompts.ts`; its loaded line `session-setup/loaded-line.ts` and its note `session-setup/left-out.ts`, called from `runner.ts` and `shape-session-tools.ts`                                                            | 10db                                   | left-out paths named once, expected ones folded  | 8,800 → ~8,300                | ~500 / ~2.6M                     |
| `prompt_snapshot`           | `setupPromptText` (`sessions/setup-prompt.ts`) over `readInstructions` (`session-setup/instructions.ts`): the repo's `AGENTS.md`, `.claude/rules`, the builder's `~/.claude/CLAUDE.md`, and `SKILL_NAMES_LINE`                                          | builder's setup (the repo's and yours) | none                                             | 5,800 → 5,800                 | none                             |
| `skill_listing`             | the builder's skills (`session-setup/builder-skills.ts`), plugins (`installed-plugins.ts`) and project skills (`project-definitions.ts`), plus the harness's                                                                                            | builder's setup                        | none (yours to turn off)                         | 4,400 → 4,400                 | none                             |
| `mcp_instructions_delta`    | each MCP server's instructions: the builder's servers (`your-mcp-*.ts`, `plugin-mcp.ts`) and claude.ai connectors (`sessions/claude-connectors.ts`). 10db's server sends none                                                                           | builder's setup                        | none (yours to turn off)                         | 2,800 → 2,800                 | none                             |
| `agent_listing_delta`       | the repo's `.claude/agents` and plugin agents                                                                                                                                                                                                           | builder's setup                        | none                                             | 1,100 → 1,100                 | none                             |

Per day is at 5,200 lane calls, the figure from the builder's transcripts of the last 24 hours. The
script's `--usage` counts it again from the transcripts it reads.

The 10db tool figures are an estimate: about 10,300 characters of descriptions and the JSON schemas of
`McpToolInputs`, with the six always-loaded tools at about 40% of the total. The script's two 10db-tool
variants give the exact before and after, and print which 10db tools loaded, which checks that Claude
Code honours the per-tool flag.

## What is not cut, and why

- **The sandbox text.** It lists the profile 10db builds, and changing the profile is Core work with
  seatbelt tests. A follow-up asks the profile to grant toolchains by real path, so it lists fewer
  entries.
- **The index-mode brief** (`TENDB_LANE_BRIEF=index`) stays off. Its decision says it waits for the
  Careful eval to hold, and that eval needs a real model run. A follow-up runs it.
- **The builder's setup.** AGENTS.md says the builder's setup comes along by default and the builder
  turns things off. The script measures each item and how often lanes called it, and a follow-up adds a
  per-project way to leave unused ones out of lanes.
- **The tool descriptions' and the brief's wording.** Rewording them needs the eval. Deferring tools
  needs none, because the text that loads is unchanged.

## Each provider

- **Claude plan.** Tool search is on, so the deferral holds: 6 of 10db's tools load and the rest wait.
- **Claude through Bedrock or an API key.** Where tool search is on, the same. Where it is off, Claude
  Code loads every tool in full, as before this change, and a lane runs as it did.
- **ChatGPT/Codex plan.** Codex ignores `_meta`, so every 10db tool loads as before. The brief's shorter
  left-out text applies to every provider.
