# A lane's starting context, piece by piece

## Brief for the builder

- **What changes for you.** A lane starts with less of 10db's own text. 10db's MCP server now loads 6 of
  its lane tools up front (`get_context`, `complete_step`, `write_handoff`, `commit`, `ask_human`,
  `record_evidence`). The rest are still listed by name, and Claude Code's tool search loads one when a
  lane first calls it. The brief no longer names every left-out path twice: the loaded line gives a
  count, and the note at the end folds the expected ones (duplicate names, 10db's own skill) into one line.
- **What it buys.** 7,660 fewer tokens on every lane call, measured: 7,130 from the tools and 530 from
  the brief. At the 5,051 lane calls of the last 24 hours that is 38.7M tokens a day. The measured pieces
  of a lane's start add up to 62,005 tokens before and 54,345 after, a cut of 12%.
- **What Claude Code itself takes.** 20,152 tokens, measured: 787 for its prompt with no tools, 15,783
  for its built-in tool schemas, and 3,582 for the sandbox text and auto mode. That is 32% of the start
  before the cut and 37% after. 10db's own share falls from 22,849 to 15,189, and your setup and
  instructions are 19,004.
- **What could go wrong, and how we'd know.** A lane might not find a deferred tool. You'd see lanes
  calling ToolSearch before `request_claim` or `propose`. Claude Code honours the per-tool flag: the run
  showed exactly the six tools loaded. Nothing a lane can do is removed: every tool, skill, server and
  instruction still reaches it.
- **Calls you might disagree with.** Index-mode briefs stay off until their eval runs. The sandbox
  profile's text is Core work, so it has its own follow-up. Your own setup (skills, plugins, servers,
  claude.ai connectors) all comes along unless you turn an item off. Lanes now say
  `ENABLE_TOOL_SEARCH=true` themselves (`laneToolSearchEnv`), so a lane on Bedrock, an API key or a gateway
  defers its tools as the plan does, and run with auto memory off, as you decided (`autoMemoryEnabled:
false` in the lane's settings). Your `~/.claude/CLAUDE.md` `@` line stays unexpanded.
- **How to turn an item off.** Settings › a project › Trust has a card each for Your Skills, Your Plugins,
  Your MCP Servers and Your claude.ai Connectors. Set an item to Off and that project's lanes, chats and
  Plan sessions leave it out, on every account kind; the brief's note names it on one line, "turned off in
  Settings › Trust". Connectors exist only on Claude plan accounts, and their list shows once a Claude plan
  session has read it. The "Saving per call" column below is what each item costs a call while it is on.
- **Needed from you.** One measuring run per account, because a lane's sandbox can't read 10db's pinned
  Claude Code, the Claude login or `~/.claude/projects`. It fills the "Saving per call" column, the real
  skill call counts and the lane-start tables further down. Run this once on each login (the plan; Bedrock
  or an API key):

  ```sh
  TENDB_LIVE_CLAUDE=1 pnpm --filter @10db/daemon measure:lane-context --usage --write
  ```

  It replaces the tables between the markers below, and writes the lane-start table of the login it ran on.

## How the numbers are made

`apps/daemon/scripts/lane-context.ts` runs one-turn SDK queries (`maxTurns: 1`, prompt "Reply with OK.",
the same `ENABLE_TOOL_SEARCH` a lane gets from `laneToolSearchEnv`, and auto memory off as a lane has it).
Each variant adds one piece to the one before, so a piece's cost is the
difference in the first response's input tokens (input, cache creation and cache read together). After
the first response it also calls `getContextUsage({ detail: 'full' })`, which counts each category, MCP
tool, skill, agent and memory file with the token-count API. That gives exact counts, not character
estimates, and it splits the ~37k that never shows in a transcript.

`ENABLE_TOOL_SEARCH` is the name Claude Code reads: it is in the SDK's bundled CLI (`sdk.mjs`).

A lane runs on the SDK's custom system prompt (`laneOptions` in
`apps/daemon/src/sessions/claude-query-options.ts`), never the `claude_code` preset. So Claude Code's
own share of a lane's start is the floor (its prompt with no tools), plus its built-in tool schemas, plus
the sandbox text it prints from the profile 10db builds. The script measures each of the three.

## What was measured

The builder's session ran the script on the plan login on 2026-11-29. The tables between the markers
are its output, unchanged. The 10db tools loaded after the cut were `ask_human`, `commit`,
`complete_step`, `get_context`, `record_evidence` and `write_handoff`: the six expected.

**Two rows were mixed, and the script now splits them.** The table below is that earlier run's output. Its
"Built-in tool schemas" row (15,783) is the built-in tools alone: `tools: []` against the default. Its
"Sandbox instructions and auto mode" row (3,582) was the sandbox variant, which sets three things at once:
the sandbox settings (the text Claude Code prints from `buildLaneProfile`'s profile), the permission mode,
and `disallowedTools` (`LANE_DISALLOWED_TOOLS` plus a `Read(...)` rule for each denied path and secret,
`sandbox/lane-sandbox.ts`). A disallowed tool leaves its schema out of the start, so that row was the sandbox
text minus whatever the disallowed tools saved: the text is larger than 3,582 and the built-in tools'
effective cost in a lane smaller than 15,783. The next run reports the sandbox text and the disallowed tools
as two rows, and a third for auto memory, which loads whatever `settingSources` says and which every other
row now keeps off. The figures in the table are not re-measured until that run.

<!-- lane-context:begin -->

Measured on the login's default model,auto mode, 2026-11-29; per day at 5051 calls in the last 24 h of lane transcripts.

| Piece                                                  | Whose           | Tokens | Tokens a day |
| ------------------------------------------------------ | --------------- | -----: | -----------: |
| Claude Code floor (no tools, empty prompt)             | Claude Code     |    787 |      3975137 |
| Built-in tool schemas                                  | Claude Code     |  15783 |     79719933 |
| Sandbox instructions and auto mode                     | Claude Code     |   3582 |     18092682 |
| Harness plugin (skills, personas)                      | 10db            |    196 |       989996 |
| 10db MCP tools, all loaded (before)                    | 10db            |  11565 |     58414815 |
| 10db MCP tools, six loaded (after)                     | 10db            |   4435 |     22401185 |
| Brief (first user prompt)                              | 10db            |  11088 |     56005488 |
| Brief, left-out text folded (after)                    | 10db            |  10558 |     53328458 |
| Instructions snapshot (builder's and repo's)           | builder's setup |   8238 |     41610138 |
| Builder's setup (skills, plugins, servers, connectors) | builder's setup |  10766 |     54379066 |

| Builder setup item                                                                        | Tokens (schemas or listing) | Instructions | Lane calls (24 h) |
| ----------------------------------------------------------------------------------------- | --------------------------: | -----------: | ----------------: |
| MCP server claude_ai_Ampsio                                                               |       0 loaded, 73 deferred |            0 |                 0 |
| MCP server claude_ai_Claude_Docs                                                          |     0 loaded, 2183 deferred |            0 |                 0 |
| MCP server claude_ai_Gmail                                                                |    0 loaded, 28578 deferred |            0 |                 0 |
| MCP server claude_ai_Google_Calendar                                                      |    0 loaded, 10222 deferred |            0 |                 0 |
| MCP server claude_ai_Google_Drive                                                         |    0 loaded, 10662 deferred |            0 |                 0 |
| MCP server claude_ai_Linear                                                               |    0 loaded, 39120 deferred |            0 |                 0 |
| MCP server claude_ai_Orgtools                                                             |     0 loaded, 5160 deferred |            0 |                 0 |
| MCP server claude_ai_Zoom_for_Claude                                                      |    0 loaded, 49531 deferred |            0 |                 0 |
| MCP server plugin_context7_context7                                                       |     0 loaded, 2062 deferred |            0 |                 0 |
| MCP server plugin_figma_figma                                                             |    0 loaded, 49526 deferred |            0 |                 0 |
| Skill 10db-task (userSettings)                                                            |                         258 |            0 |                 0 |
| Skill aside-browser (userSettings)                                                        |                          99 |            0 |                 0 |
| Skill coordinating-builds (userSettings)                                                  |                          77 |            0 |                 0 |
| Skill debugging (userSettings)                                                            |                          73 |            0 |                 0 |
| Skill screens (userSettings)                                                              |                          62 |            0 |                 0 |
| Skill test-speed-audit (userSettings)                                                     |                          83 |            0 |                 0 |
| Skill frontend-design:frontend-design:frontend-design (plugin)                            |                          80 |            0 |                 0 |
| Skill typesafe:typesafe:typesafe-ai (plugin)                                              |                         228 |            0 |                 0 |
| Skill figma:figma:figma-3d-transforms (plugin)                                            |                         138 |            0 |                 0 |
| Skill figma:figma:figma-code-connect (plugin)                                             |                          92 |            0 |                 0 |
| Skill figma:figma:figma-code-workflows (plugin)                                           |                         161 |            0 |                 0 |
| Skill figma:figma:figma-create-new-file (plugin)                                          |                          65 |            0 |                 0 |
| Skill figma:figma:figma-design-to-code (plugin)                                           |                         181 |            0 |                 0 |
| Skill figma:figma:figma-generate-design (plugin)                                          |                         330 |            0 |                 0 |
| Skill figma:figma:figma-generate-diagram (plugin)                                         |                         270 |            0 |                 0 |
| Skill figma:figma:figma-generate-library (plugin)                                         |                         250 |            0 |                 0 |
| Skill figma:figma:figma-generative-plugins (plugin)                                       |                          84 |            0 |                 0 |
| Skill figma:figma:figma-implement-motion (plugin)                                         |                         135 |            0 |                 0 |
| Skill figma:figma:figma-shaders (plugin)                                                  |                          92 |            0 |                 0 |
| Skill figma:figma:figma-spec (plugin)                                                     |                          89 |            0 |                 0 |
| Skill figma:figma:figma-swiftui (plugin)                                                  |                         211 |            0 |                 0 |
| Skill figma:figma:figma-use (plugin)                                                      |                         188 |            0 |                 0 |
| Skill figma:figma:figma-use-figjam (plugin)                                               |                          65 |            0 |                 0 |
| Skill figma:figma:figma-use-motion (plugin)                                               |                         109 |            0 |                 0 |
| Skill figma:figma:figma-use-slides (plugin)                                               |                          65 |            0 |                 0 |
| Skill cowork-plugin-management:cowork-plugin-management:cowork-plugin-customizer (plugin) |                         110 |            0 |                 0 |
| Skill cowork-plugin-management:cowork-plugin-management:create-cowork-plugin (plugin)     |                         131 |            0 |                 0 |
| Skill ostack:ostack:decision-room (plugin)                                                |                         175 |            0 |                 0 |
| Skill ostack:ostack:unpack (plugin)                                                       |                         154 |            0 |                 0 |
| Skill ostack:ostack:whats-bothering-you (plugin)                                          |                         159 |            0 |                 0 |
| Skill dataviz (built-in)                                                                  |                         482 |            0 |                 0 |
| Skill update-config (built-in)                                                            |                         236 |            0 |                 0 |
| Skill keybindings-help (built-in)                                                         |                          83 |            0 |                 0 |
| Skill code-review (built-in)                                                              |                         331 |            0 |                 0 |
| Skill simplify (built-in)                                                                 |                          63 |            0 |                 0 |
| Skill fewer-permission-prompts (built-in)                                                 |                          64 |            0 |                 0 |
| Skill loop (built-in)                                                                     |                         115 |            0 |                 0 |
| Skill schedule (built-in)                                                                 |                         127 |            0 |                 0 |
| Skill claude-api (built-in)                                                               |                         361 |            0 |                 0 |
| Skill workflow-authoring (built-in)                                                       |                          84 |            0 |                 0 |
| Skill run (built-in)                                                                      |                         123 |            0 |                 0 |
| Skill plugin-authoring (built-in)                                                         |                          89 |            0 |                 0 |
| Skill init (built-in)                                                                     |                          22 |            0 |                 0 |
| Skill security-review (built-in)                                                          |                          30 |            0 |                 0 |
| Skill asset-scoring (syncedSkills)                                                        |                         221 |            0 |                 0 |
| Skill built-in-browser (syncedSkills)                                                     |                         285 |            0 |                 0 |
| Skill chrome-browser (syncedSkills)                                                       |                         262 |            0 |                 0 |
| Skill computer-use (syncedSkills)                                                         |                         322 |            0 |                 0 |
| Skill anthropic-skills:deep-research (syncedSkills)                                       |                         201 |            0 |                 0 |
| Skill docs (syncedSkills)                                                                 |                         343 |            0 |                 0 |
| Skill docx (syncedSkills)                                                                 |                         320 |            0 |                 0 |
| Skill evaluator-review (syncedSkills)                                                     |                         188 |            0 |                 0 |
| Skill google-workspace (syncedSkills)                                                     |                         330 |            0 |                 0 |
| Skill import-memory (syncedSkills)                                                        |                          58 |            0 |                 0 |
| Skill pdf (syncedSkills)                                                                  |                         154 |            0 |                 0 |
| Skill pptx (syncedSkills)                                                                 |                         328 |            0 |                 0 |
| Skill skill-creator (syncedSkills)                                                        |                         118 |            0 |                 0 |
| Skill anthropic-skills:socratic-tutor (syncedSkills)                                      |                          11 |            0 |                 0 |
| Skill xlsx (syncedSkills)                                                                 |                         324 |            0 |                 0 |
| Memory file ~/.claude/CLAUDE.md                                                           |                          31 |            0 |                 - |
| Memory file ~/Projects/agent-os/instructions/AGENTS.md                                    |                        2517 |            0 |                 - |

<!-- lane-context:end -->

How to read the tables:

- **The pieces add up, but not to a real lane's first call.** Each row of the first table is the
  difference between two runs, so the rows sum to a start: 62,005 tokens before the cut and 54,345 after.
  Across 239 recent lane transcripts the median first call is 64k (the builder's first look was 65-68k), so
  11-14k, now about 10k after the cut, is not in the rows. Candidates, none measured yet: the connectors' and
  servers' instructions (about 2.8k by character count) and the agent listing (about 1.1k), which the
  one-turn run lacks; auto memory, which those transcripts include, since Claude Code loads it whatever
  `settingSources` says and lanes only now turn it off; and the memory files, counted in both the setup row
  and the instructions snapshot (the script now leaves them out of the setup row). The lane-start tables
  below close the gap: they hold a one-turn run of the whole lane (tools deferred, instructions snapshot,
  the real brief) and set Claude Code's count of each category against the first response's input, so what
  no category holds shows as its own row.
- **The user-memory file is not in a lane.** Lanes pass `settingSources` `[]` or `['project']`, so
  `~/.claude/CLAUDE.md` never loads as a memory file. 10db's reader (`session-setup/instructions.ts`) puts it
  in the instructions snapshot with its `@` import line unexpanded (31 tokens), as the builder wants it.
- **A deferred server costs its tool names, not its schemas.** "49,526 deferred" is what Figma's schemas
  would cost if they loaded. With tool search on they don't, and each call pays only for the list of
  names. The 10,766 for the whole setup is measured. The script now splits it per server: one more run
  per server with `disallowedTools: ['mcp__<server>']`, against the setup run, gives the "Saving per
  call" column. A skill's saving is its listing's tokens.
- **The skill and memory counts are Claude Code's own count of each listing.** They add up to more than
  10,766, because the built-in skills (2,210) are probably already in the built-in tools row. That
  split is a guess.
- **The setup was measured as Claude Code loads it from the builder's home,** not as 10db passes it to
  a lane. A lane leaves some of it out (see the note at the end of any brief) and adds claude.ai
  connectors' instructions, so a lane's figure differs a little.
- **"Instructions" is 0 everywhere** because the one-turn run reported no server instructions. A real
  lane gets them from the connectors (about 2.8k by character count, an estimate).
- **No lane called any of the builder's MCP servers in 24 hours.** The server counts are reliable. The
  skill counts are not: the run compared a lane's call name (`yours:debugging`, `figma:figma-use`)
  with the listing's name (`debugging`, `figma:figma:figma-use`), which never match. The script now
  compares bare names, and the next run gives real skill counts.

## Every piece, where it comes from

Tokens are measured unless marked. Per day is at 5,051 lane calls, counted by `--usage` from the last
24 hours of lane transcripts.

<<<<<<< 4666ff3b511d044f55331121b7dc6f7df96a767c
| Piece (transcript name)     | Source in the code                                                                                                                                                                                                                                      | Whose                                  | Cut here                                                                                    | Tokens, before → after                                                           | Saving per call / per day |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------- |
| Claude Code's system prompt | the SDK's custom prompt: empty for a lane with no setup (`laneOptions`)                                                                                                                                                                                 | Claude Code                            | none                                                                                        | 787 → 787                                                                        | none                      |
| Built-in tool schemas       | Claude Code; a lane sets no `tools` option, so every built-in loads                                                                                                                                                                                     | Claude Code                            | none                                                                                        | 15,783 → 15,783                                                                  | none                      |
| `sandbox_instructions`      | Claude Code prints `buildLaneProfile`'s settings: the first 50 entries of each list, then "… and N more". Most of the text is `versionsAccess` in `sandbox/toolchain-reads.ts` (every file of every mise version under each alias) and the npmrc denies | Claude Code, from 10db's profile       | each version once by real path, aliases as single entries, denies only where a read reaches | 3,582 (measured, includes auto mode) → after: pending the builder's measured run | pending                   |
| Harness plugin              | `packages/harness/plugin`: 5 skills, 5 personas, loaded by `resolveHarnessDir()`                                                                                                                                                                        | 10db                                   | none (small, and every lane uses it)                                                        | 196 → 196                                                                        | none                      |
| 10db's MCP tools            | `mcp/server.ts` `laneTools`, `TOOL_DESCRIPTIONS` (`mcp/tools.ts`), `PLAN_TOOL_DESCRIPTIONS`, `McpToolInputs` (`packages/contracts/src/mcp-tools.ts`); `buildMcpServers` in `sessions/claude-session.ts` no longer loads the whole server                | 10db                                   | 6 load; the rest wait behind tool search                                                    | 11,565 → 4,435                                                                   | 7,130 / 36.0M             |
| Brief (first user prompt)   | `buildSessionPrompt` in `briefing/prompts.ts`; its loaded line `session-setup/loaded-line.ts` and its note `session-setup/left-out.ts`, called from `runner.ts` and `shape-session-tools.ts`                                                            | 10db                                   | left-out paths named once, expected ones folded                                             | 11,088 → 10,558                                                                  | 530 / 2.7M                |
| `prompt_snapshot`           | `setupPromptText` (`sessions/setup-prompt.ts`) over `readInstructions` (`session-setup/instructions.ts`): the repo's `AGENTS.md`, `.claude/rules`, the builder's `~/.claude/CLAUDE.md`, and `SKILL_NAMES_LINE`                                          | builder's setup (the repo's and yours) | none                                                                                        | 8,238 → 8,238                                                                    | none                      |
| `skill_listing`             | the builder's skills (`session-setup/builder-skills.ts`), plugins (`installed-plugins.ts`) and project skills (`project-definitions.ts`), plus the harness's                                                                                            | builder's setup                        | none (yours to turn off)                                                                    | part of 10,766                                                                   | none                      |
| `deferred_tools_delta`      | Claude Code lists every deferred MCP tool by name: the builder's servers (`your-mcp-*.ts`, `plugin-mcp.ts`) and connectors (`sessions/claude-connectors.ts`). 10db's deferred names are counted in its own row                                          | builder's setup                        | none (yours to turn off)                                                                    | part of 10,766                                                                   | none                      |
| `mcp_instructions_delta`    | each MCP server's instructions: the builder's servers and claude.ai connectors. 10db's server sends none                                                                                                                                                | builder's setup                        | none (yours to turn off)                                                                    | 2,800 (est., char/4)                                                             | none                      |
| `agent_listing_delta`       | the repo's `.claude/agents` and plugin agents                                                                                                                                                                                                           | builder's setup                        | none                                                                                        | 1,100 (est., char/4)                                                             | none                      |
| **All measured pieces**     |                                                                                                                                                                                                                                                         |                                        |                                                                                             | **62,005 → 54,345**                                                              | **7,660 / 38.7M**         |
||||||| 706750439
| Piece (transcript name)     | Source in the code                                                                                                                                                                                                                                      | Whose                                  | Cut here                                        | Tokens, before → after | Saving per call / per day |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ----------------------------------------------- | ---------------------- | ------------------------- |
| Claude Code's system prompt | the SDK's custom prompt: empty for a lane with no setup (`laneOptions`)                                                                                                                                                                                 | Claude Code                            | none                                            | 787 → 787              | none                      |
| Built-in tool schemas       | Claude Code; a lane sets no `tools` option, so every built-in loads                                                                                                                                                                                     | Claude Code                            | none                                            | 15,783 → 15,783        | none                      |
| `sandbox_instructions`      | Claude Code prints `buildLaneProfile`'s settings: the first 50 entries of each list, then "… and N more". Most of the text is `versionsAccess` in `sandbox/toolchain-reads.ts` (every file of every mise version under each alias) and the npmrc denies | Claude Code, from 10db's profile       | none (Core; follow-up)                          | 3,582 → 3,582          | none yet                  |
| Harness plugin              | `packages/harness/plugin`: 5 skills, 5 personas, loaded by `resolveHarnessDir()`                                                                                                                                                                        | 10db                                   | none (small, and every lane uses it)            | 196 → 196              | none                      |
| 10db's MCP tools            | `mcp/server.ts` `laneTools`, `TOOL_DESCRIPTIONS` (`mcp/tools.ts`), `PLAN_TOOL_DESCRIPTIONS`, `McpToolInputs` (`packages/contracts/src/mcp-tools.ts`); `buildMcpServers` in `sessions/claude-session.ts` no longer loads the whole server                | 10db                                   | 6 load; the rest wait behind tool search        | 11,565 → 4,435         | 7,130 / 36.0M             |
| Brief (first user prompt)   | `buildSessionPrompt` in `briefing/prompts.ts`; its loaded line `session-setup/loaded-line.ts` and its note `session-setup/left-out.ts`, called from `runner.ts` and `shape-session-tools.ts`                                                            | 10db                                   | left-out paths named once, expected ones folded | 11,088 → 10,558        | 530 / 2.7M                |
| `prompt_snapshot`           | `setupPromptText` (`sessions/setup-prompt.ts`) over `readInstructions` (`session-setup/instructions.ts`): the repo's `AGENTS.md`, `.claude/rules`, the builder's `~/.claude/CLAUDE.md`, and `SKILL_NAMES_LINE`                                          | builder's setup (the repo's and yours) | none                                            | 8,238 → 8,238          | none                      |
| `skill_listing`             | the builder's skills (`session-setup/builder-skills.ts`), plugins (`installed-plugins.ts`) and project skills (`project-definitions.ts`), plus the harness's                                                                                            | builder's setup                        | none (yours to turn off)                        | part of 10,766         | none                      |
| `deferred_tools_delta`      | Claude Code lists every deferred MCP tool by name: the builder's servers (`your-mcp-*.ts`, `plugin-mcp.ts`) and connectors (`sessions/claude-connectors.ts`). 10db's deferred names are counted in its own row                                          | builder's setup                        | none (yours to turn off)                        | part of 10,766         | none                      |
| `mcp_instructions_delta`    | each MCP server's instructions: the builder's servers and claude.ai connectors. 10db's server sends none                                                                                                                                                | builder's setup                        | none (yours to turn off)                        | 2,800 (est., char/4)   | none                      |
| `agent_listing_delta`       | the repo's `.claude/agents` and plugin agents                                                                                                                                                                                                           | builder's setup                        | none                                            | 1,100 (est., char/4)   | none                      |
| **All measured pieces**     |                                                                                                                                                                                                                                                         |                                        |                                                 | **62,005 → 54,345**    | **7,660 / 38.7M**         |
=======
| Piece (transcript name)     | Source in the code                                                                                                                                                                                                                                      | Whose                                  | Cut here                                        | Tokens, before → after | Saving per call / per day |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ----------------------------------------------- | ---------------------- | ------------------------- |
| Claude Code's system prompt | the SDK's custom prompt: empty for a lane with no setup (`laneOptions`)                                                                                                                                                                                 | Claude Code                            | none                                            | 787 → 787              | none                      |
| Built-in tool schemas       | Claude Code; a lane sets no `tools` option, so every built-in loads                                                                                                                                                                                     | Claude Code                            | none                                            | 15,783 → 15,783        | none                      |
| Sandbox `disallowedTools`   | `LANE_DISALLOWED_TOOLS` and the `Read(...)` rules `createLaneSandbox` adds (`sandbox/lane-sandbox.ts`); a disallowed tool's schema is left out. Measured with the sandbox text before; the script now reports it as its own row                         | Claude Code, from 10db's profile       | none                                            | in the 3,582 row       | none                      |
| Auto memory                 | Claude Code loads it whatever `settingSources` says; a lane's settings set `autoMemoryEnabled: false` (`laneOptions`). The script measures it by leaving it on in one variant                                                                           | builder's setup                        | off for lanes                                   | measured next run → 0  | the whole row             |
| `sandbox_instructions`      | Claude Code prints `buildLaneProfile`'s settings: the first 50 entries of each list, then "… and N more". Most of the text is `versionsAccess` in `sandbox/toolchain-reads.ts` (every file of every mise version under each alias) and the npmrc denies | Claude Code, from 10db's profile       | none (Core; follow-up)                          | 3,582 → 3,582          | none yet                  |
| Harness plugin              | `packages/harness/plugin`: 5 skills, 5 personas, loaded by `resolveHarnessDir()`                                                                                                                                                                        | 10db                                   | none (small, and every lane uses it)            | 196 → 196              | none                      |
| 10db's MCP tools            | `mcp/server.ts` `laneTools`, `TOOL_DESCRIPTIONS` (`mcp/tools.ts`), `PLAN_TOOL_DESCRIPTIONS`, `McpToolInputs` (`packages/contracts/src/mcp-tools.ts`); `buildMcpServers` in `sessions/claude-session.ts` no longer loads the whole server                | 10db                                   | 6 load; the rest wait behind tool search        | 11,565 → 4,435         | 7,130 / 36.0M             |
| Brief (first user prompt)   | `buildSessionPrompt` in `briefing/prompts.ts`; its loaded line `session-setup/loaded-line.ts` and its note `session-setup/left-out.ts`, called from `runner.ts` and `shape-session-tools.ts`                                                            | 10db                                   | left-out paths named once, expected ones folded | 11,088 → 10,558        | 530 / 2.7M                |
| `prompt_snapshot`           | `setupPromptText` (`sessions/setup-prompt.ts`) over `readInstructions` (`session-setup/instructions.ts`): the repo's `AGENTS.md`, `.claude/rules`, the builder's `~/.claude/CLAUDE.md`, and `SKILL_NAMES_LINE`                                          | builder's setup (the repo's and yours) | none                                            | 8,238 → 8,238          | none                      |
| `skill_listing`             | the builder's skills (`session-setup/builder-skills.ts`), plugins (`installed-plugins.ts`) and project skills (`project-definitions.ts`), plus the harness's                                                                                            | builder's setup                        | none (yours to turn off)                        | part of 10,766         | none                      |
| `deferred_tools_delta`      | Claude Code lists every deferred MCP tool by name: the builder's servers (`your-mcp-*.ts`, `plugin-mcp.ts`) and connectors (`sessions/claude-connectors.ts`). 10db's deferred names are counted in its own row                                          | builder's setup                        | none (yours to turn off)                        | part of 10,766         | none                      |
| `mcp_instructions_delta`    | each MCP server's instructions: the builder's servers and claude.ai connectors. 10db's server sends none                                                                                                                                                | builder's setup                        | none (yours to turn off)                        | 2,800 (est., char/4)   | none                      |
| `agent_listing_delta`       | the repo's `.claude/agents` and plugin agents                                                                                                                                                                                                           | builder's setup                        | none                                            | 1,100 (est., char/4)   | none                      |
| **All measured pieces**     |                                                                                                                                                                                                                                                         |                                        |                                                 | **62,005 → 54,345**    | **7,660 / 38.7M**         |
>>>>>>> 8c6a568806ea1661bb52331c06d871c0298d25f0

The last two builder rows were not measured on their own: the one-turn run reported no server
instructions and no agents, so they keep the task's character counts and stay out of the total.

The brief measured is the newest lane's brief in the transcripts, with its left-out text in the old
form and in the new one. The 10db tools' "after" figure includes the names of the deferred tools.

## What is not cut, and why

- **The sandbox text, in part.** The profile now grants each mise version's files once, by real path,
  and each alias link (`1`, `1.7`, `latest`) as one entry. Seatbelt matches canonical paths, so a read
  or deny spelled through an alias link never took effect, and dropping it grants nothing new. denyRead
  keeps only the secrets a read reaches. That brings denyRead under Claude Code's 50-entry cap, but
  allowRead still grows with each installed version and passes it on a machine with many tools. A
  follow-up decides whether to grant mise installs by glob. The script prints each list's length, and
  the "after" figure waits for a measured run outside a lane.
- **The index-mode brief** (`TENDB_LANE_BRIEF=index`) stays off. Its decision says it waits for the
  Careful eval to hold, and that eval needs a real model run. A follow-up runs it.
- **The builder's setup.** AGENTS.md says the builder's setup comes along by default and the builder
  turns things off. The script measures each item and how often lanes called it, and Settings › Trust
  switches each one off for a project (see the brief).
- **The tool descriptions' and the brief's wording.** Rewording them needs the eval. Deferring tools
  needs none, because the text that loads is unchanged.

## A real lane's first call

One table per login, written by `measure:lane-context --usage --write` from a one-turn run of the whole lane:
tools deferred as a lane has them, the instructions snapshot, the real brief, auto memory off. "Not in any
category" is the first response's input less what Claude Code's count holds, and is the part to keep under 2k.
The deferral shows in the tool counts: the same six 10db tools loaded and the rest deferred, on every login,
and a first call within 2k of the plan's. Until a login has been run, its block says so.

Plan:

<!-- lane-start:plan:begin -->

Not measured yet: a lane's sandbox can't read the Claude login. Run the command in the brief on the plan login.

<!-- lane-start:plan:end -->

Bedrock (an API key's run is a third block, `lane-start:api-key`, added where an API-key login exists):

<!-- lane-start:bedrock:begin -->

Not measured yet: run the command in the brief on a Bedrock login.

<!-- lane-start:bedrock:end -->

## Each provider

Claude Code's tool search decides whether a lane's MCP tools load in full or wait behind a list of names.
From Claude Code's current docs it is on by default (`ENABLE_TOOL_SEARCH` unset counts as true) on every
account 10db supports. It is off only for a model before Opus 4 or Sonnet 4 (Haiku included), an old
Agent Platform model, Foundry on Azure, HIPAA, and with `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS`. The one
gap is a gateway: behind `ANTHROPIC_BASE_URL` it is on by default only from Claude Code 2.1.304, and 10db
pins 2.1.302 (`CLAUDE_CODE_VERIFIED_ON`). A lane therefore sets `ENABLE_TOOL_SEARCH=true` itself
(`laneToolSearchEnv`, `sessions/lane-tool-search.ts`, used by `buildQueryOptions` and the measuring script)
unless the model has no tool search, the account is Foundry, the experimental betas are off, or the builder
set the variable (their choice stands). 10db's accounts do not set `ANTHROPIC_BASE_URL` today (it is a
stripped billing switch), so the explicit setting costs nothing on them and covers a gateway the day one is
added or the pin moves; the pin can drop it by moving to 2.1.304.

- **Claude plan.** Tool search is on: 6 of 10db's tools load and the rest wait. Measured: first calls near
  64k, against 250k with everything loaded.
- **Claude through an API key or Bedrock.** The same, by default and now by the explicit setting. The
  Bedrock lane-start table is the measurement that its first call is within 2k of the plan's. Where a model
  has no tool search the lane runs as before this change, with every tool in full, and the note in the
  brief names none of that: it is Claude Code's behaviour.
- **ChatGPT/Codex plan.** Codex ignores `_meta` and has no tool deferral, so every 10db tool loads in full,
  as before: the cut of 7,130 tokens does not reach a Codex lane. A follow-up closes that by giving Codex a
  smaller tool set for lanes. The brief's shorter left-out text applies to every provider.
- **Auto memory.** Claude Code only. Codex has none, so a Codex lane loads nothing of the kind.
