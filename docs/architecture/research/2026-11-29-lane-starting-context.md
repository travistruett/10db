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
  claude.ai connectors) is measured, not turned off.
- **Update: lanes start without the built-ins they can't use.** Every lane now leaves out EnterPlanMode,
  ExitPlanMode, Workflow, SendMessage and ListAgents, plus WebSearch and WebFetch while the Web switch is
  off, and a read-only step also leaves out Edit, Write, MultiEdit and NotebookEdit. Lanes also drop
  Claude Code's bundled skills and its commit/PR guidance in Bash's description. Expected saving: about
  2.2k a call for the bundled skills, an estimated 1-2k for the git guidance, and each refused tool's
  schema. The per-tool figures come from the next run (see "Built-in tools a lane starts without").
- **Needed from you.** One run on your login, because a lane's sandbox can't read 10db's pinned Claude
  Code, the Claude login or `~/.claude/projects`:

  ```sh
  TENDB_LIVE_CLAUDE=1 pnpm --filter @10db/daemon measure:lane-context --usage --days 7 --write
  ```

  It replaces the tables between the markers below.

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

## What was measured

The builder's session ran the script on the plan login on 2026-11-29. The tables between the markers
are its output, unchanged. The 10db tools loaded after the cut were `ask_human`, `commit`,
`complete_step`, `get_context`, `record_evidence` and `write_handoff`: the six expected.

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

- **The pieces add up.** Each row of the first table is the difference between two runs, so the rows
  sum to a start: 62,005 tokens before the cut and 54,345 after. The builder's transcripts showed a first
  call of 65-68k. The gap is probably what a real lane has and these runs don't, such as the connectors'
  instructions and a longer brief; that is a guess.
- **A deferred server costs its tool names, not its schemas.** "49,526 deferred" is what Figma's schemas
  would cost if they loaded. With tool search on they don't, and each call pays only for the list of
  names. The 10,766 for the whole setup is measured; its split per server is not.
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

The last two builder rows were not measured on their own: the one-turn run reported no server
instructions and no agents, so they keep the task's character counts and stay out of the total.

The brief measured is the newest lane's brief in the transcripts, with its left-out text in the old
form and in the new one. The 10db tools' "after" figure includes the names of the deferred tools.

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

## Built-in tools a lane starts without

`laneRefusedTools` (`apps/daemon/src/permissions/lane-refused-tools.ts`) names them per step, and
`laneOptions` passes them as the SDK's `disallowedTools`, which its docs say removes a tool "from the
model's context", together with the sandbox's own list (`LANE_DISALLOWED_TOOLS`). It is a denylist, so a
tool a later Claude Code adds still reaches lanes; `guard/reviewed-tools.ts` makes each bump review it.

| Left out                                       | When                  | Why                                                                      |
| ---------------------------------------------- | --------------------- | ------------------------------------------------------------------------ |
| EnterPlanMode, ExitPlanMode                    | every step            | a lane that waits on plan approval is a bug                              |
| Workflow, SendMessage, ListAgents              | every step            | the guard always asks about them (`guard/reviewed-tools.ts`)             |
| WebSearch, WebFetch                            | the Web switch is off | the guard sends every web call to the broker then (`pre-tool-use.ts`)    |
| Edit, Write, MultiEdit, NotebookEdit           | read-only steps       | the step changes no file                                                 |
| bundled skills (`disableBundledSkills: true`)  | every step            | about 2.2k a call; none of 124 Skill calls in 237 lane sessions used one |
| git guidance (`includeGitInstructions: false`) | every step            | lanes commit only through 10db's `commit` tool                           |

Never left out: ToolSearch (without it every MCP tool loads up front, far more than this saves), Skill,
Agent, Bash, Read, Grep, Glob, Monitor and the Task tools. No harness skill names a left-out tool, and the
repository tracks no notebooks.

The script measures each of these on its own against the sandboxed lane, then the read-only refused set
with both settings ("refused set (after)"). For each refused name it checks Claude Code's own listing
(`systemTools` and `deferredBuiltinTools` from `getContextUsage`) and writes "schema removed" or "still
loaded". With `--usage` it also counts each built-in a lane called over `--days`, by the role in its brief,
not counting calls the guard refused, and names any refused tool a role still used. These rows are not in
the tables above yet: the lane that made the change can't run the script, so the builder's next run
writes them. If a name shows "still loaded", the fallback is the SDK's `tools` option built from a pinned
built-in list beside `CLAUDE_TOOLS_REVIEWED`, minus the refused names. If a role used a refused tool, it
comes off that role's list.

## Each provider

- **Built-ins a lane starts without.** Claude plan and Claude through Bedrock or an API key: applies, the
  same set. ChatGPT/Codex plan: Codex ignores Claude's tool options, so a Codex lane keeps its whole tool
  set, read-only steps included; its sandbox and guard still refuse what they refused before. What it
  lacks is the saving, and no per-step tool limit.
- **Claude plan.** Tool search is on, so the deferral holds: 6 of 10db's tools load and the rest wait.
- **Claude through Bedrock or an API key.** Where tool search is on, the same. Where it is off, Claude
  Code loads every tool in full, as before this change, and a lane runs as it did.
- **ChatGPT/Codex plan.** Codex ignores `_meta`, so every 10db tool loads as before. The brief's shorter
  left-out text applies to every provider.
