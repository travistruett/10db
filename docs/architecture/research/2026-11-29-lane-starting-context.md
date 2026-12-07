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
- **Instructions read as Claude Code reads them.** A rule with `paths:` loads only in a lane whose areas
  it names, block HTML comments are dropped, and an unsandboxed lane no longer gets CLAUDE.md and the
  rules twice. The root `AGENTS.md` is 176 lines, its git-guard detail moved to `tests/repo/AGENTS.md`.
  Instructions per lane call: 8,238 tokens measured before, about 7,500 after (an estimate; see
  [Instructions per lane call](#instructions-per-lane-call)).
- **How to turn an item off.** Settings › a project › Trust has a card each for Your Skills, Your Plugins,
  Your MCP Servers and Your claude.ai Connectors. Set an item to Off and that project's lanes, chats and
  Plan sessions leave it out, on every account kind; the brief's note names it on one line, "turned off in
  Settings › Trust". Connectors exist only on Claude plan accounts, and their list shows once a Claude plan
  session has read it. The "Saving per call" column below is what each item costs a call while it is on. For a
  skill it is the listing's size. For a server it is a measured delta (the setup run against one with that
  server's tools disallowed); it reads "below noise" where the delta was 0 or less, because a saving can't be
  that, and "name list est." beside it is the deferred tool names' size by character count. The plan login's
  run read every server as below noise, so the table after the markers gives each server's saving by that
  estimate: 2,313 tokens a call for all ten, Linear (693) and Figma (566) the largest. The skill call
  counts are real: apart from one call to typesafe-ai, the 25 Skill-tool calls were the harness's own planning
  and review skills, which the setup listing doesn't hold.
- **Update: lanes start without the built-ins they can't use.** Every lane now leaves out Workflow,
  SendMessage and ListAgents, plus WebSearch and WebFetch while the Web switch is off, and a read-only step
  also leaves out Edit, Write, MultiEdit, NotebookEdit, EnterPlanMode and ExitPlanMode. Lanes also drop
  Claude Code's commit/PR guidance in Bash's description. They keep its bundled skills: the 2,210 first
  cited was the skill listing's size, and `measure:lane-context` measured `disableBundledSkills: true` at
  -4,005 and then -4,010, so turning them off adds about 4k a call
  (`decisions/2026-11-30-lanes-keep-claude-codes-bundled-skills.md`; both runs had the Bedrock variables
  set, and a plan-login run is still owed).
  - **Measured saving a call, per tool** (plan login, one day of transcripts; each is "schema removed" from
    the start): Workflow 1,982, WebFetch 601, ListAgents 409, WebSearch 141, SendMessage 73, Edit 354, Write
    239, NotebookEdit 7, EnterPlanMode 14, ExitPlanMode 14, and 357 for the git guidance. A read-only step
    with Web off saves 6,537 in all. The earlier character-count estimates (about 1.8k, 0.4k and 0.1k) are
    the before-run's and are kept below only for comparison.
  - **Calls by role, one day:** no lane called a refused tool (the "Refused but used" line says none), so
    none had to come back. The count is for one day, not the seven the task names.
  - **No tool a lane could run is left out.** A lane keeps the tool of any skipped call you approved with
    Run these now, so that call runs on its next start, and a Workbench pass, where you answer cards, keeps
    Workflow, SendMessage, ListAgents and the web tools. A test holds it: every name left out is one the
    session can't run (`decisions/2026-11-30-a-session-keeps-a-tool-a-card-or-an-approved-call-can-run.md`).
  - **Still owed:** the same run with `--days 7` (the command under "Needed from you"), which only the
    builder's login can make. Until it runs, the edit steps keep EnterPlanMode, ExitPlanMode and
    NotebookEdit (see "Built-in tools a lane starts without").
  - **Codex lanes are unchanged:** Codex ignores `disallowedTools`, so a Codex lane keeps its built-in tools,
    gets none of this saving and has no per-step tool limit. The guard, the sandbox and the broker refuse
    what they refused before. Its MCP tools are another matter: Codex defers them itself ("Each provider").
- **Measured after #1088, #1091 and #1096** (plan login, claude-opus-5-5, 2026-11-30; the tables below).
  - **A lane's first response's input is 36,524 tokens**, by Claude Code's own count. The goal's 35k is about 1.5k
    away.
  - **The sandbox text and auto mode** went from 5,220 tokens to 4,742, a cut of 478 a call. That is the same
    script, run without `--write` on #1088's merge commit just before #1091. After the cuts the profile prints 35
    `denyRead` and 142 `allowRead` entries. The cut is modest because Claude Code prints only the first 50 entries
    of each list, and `allowRead` still passed 50 (tsk_01a229da). Granting mise's versions and PATH-entry files by
    read pattern then brings `allowRead` under 50 too ("What is not cut, and why").
  - **The first run's 3,582 for this row doesn't compare**: it was measured before #1088 split the sandbox's
    disallowed tools into their own row (−1,742 now).
  - **The two runs' totals** (38,908 before #1091, 36,524 after) also differ by their briefs (6,961 against
    5,053), because each run measures the newest brief in the transcripts.
  - **Real lanes' median first call** over the last day was 55,753, mostly from lanes that started before these
    cuts installed at about 00:40Z. A rerun with `--days 7` after a week of lanes gives the real after.
- **Needed from you.** One measuring run per remaining account, because a lane's sandbox can't read 10db's
  pinned Claude Code, the Claude login or `~/.claude/projects`, so the tables between the markers are
  rewritten only by your run. The plan login's run is in. It is still owed on Bedrock or an API key, and
  again on the plan login to fill the per-server savings that read "below noise" and the sandbox row's
  tokens after the read-pattern grants (allowRead 40). Each run is billed to the
  account it runs on, about one query per server plus the base runs. Run it once on each login:

  ```sh
  TENDB_LIVE_CLAUDE=1 pnpm --filter @10db/daemon measure:lane-context --usage --days 7 --write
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

Measured on the login's default model, auto mode, 2026-11-30; per day at 2678 calls a day over the last 1 day(s) of lane transcripts.

| Piece                                                                         | Whose           | Tokens | Tokens a day |
| ----------------------------------------------------------------------------- | --------------- | -----: | -----------: |
| Claude Code floor (no tools, empty prompt)                                    | Claude Code     |    782 |      2094196 |
| Built-in tool schemas                                                         | Claude Code     |  15783 |     42266874 |
| Auto memory (lanes run with it off)                                           | builder's setup |      0 |            0 |
| Sandbox instructions and auto mode                                            | Claude Code     |   4742 |     12699076 |
| Sandbox disallowed tools (87 names)                                           | Claude Code     |  -1742 |     -4665076 |
| Harness plugin (skills, personas)                                             | 10db            |    192 |       514176 |
| 10db MCP tools, all loaded (before)                                           | 10db            |  11570 |     30984460 |
| 10db MCP tools, six loaded (after)                                            | 10db            |   4445 |     11903710 |
| Brief (first user prompt)                                                     | 10db            |   5053 |     13531934 |
| Instructions snapshot (builder's and repo's)                                  | builder's setup |   7265 |     19455670 |
| Builder's setup (skills, plugins, servers, connectors; memory files left out) | builder's setup |   8218 |     22007804 |

| Builder setup item                                                                        | Tokens (schemas or listing) | Instructions | Saving per call | Lane calls (24 h) |
| ----------------------------------------------------------------------------------------- | --------------------------: | -----------: | --------------: | ----------------: |
| MCP server claude_ai_Ampsio                                                               |       0 loaded, 73 deferred |            0 |               0 |                 0 |
| MCP server claude_ai_Claude_Docs                                                          |     0 loaded, 2183 deferred |            0 |             -90 |                 0 |
| MCP server claude_ai_Gmail                                                                |    0 loaded, 28578 deferred |            0 |               0 |                 0 |
| MCP server claude_ai_Google_Calendar                                                      |    0 loaded, 10222 deferred |            0 |               0 |                 0 |
| MCP server claude_ai_Google_Drive                                                         |    0 loaded, 10662 deferred |            0 |               0 |                 0 |
| MCP server claude_ai_Linear                                                               |    0 loaded, 39120 deferred |            0 |               0 |                 0 |
| MCP server claude_ai_Orgtools                                                             |     0 loaded, 5160 deferred |            0 |             -90 |                 0 |
| MCP server claude_ai_Zoom_for_Claude                                                      |    0 loaded, 49531 deferred |            0 |             -90 |                 0 |
| MCP server plugin_context7_context7                                                       |     0 loaded, 2062 deferred |            0 |             -90 |                 0 |
| MCP server plugin_figma_figma                                                             |    0 loaded, 49526 deferred |            0 |               0 |                 0 |
| Skill 10db-task (userSettings)                                                            |                         258 |            0 |             258 |                 0 |
| Skill aside-browser (userSettings)                                                        |                          99 |            0 |              99 |                 0 |
| Skill coordinating-builds (userSettings)                                                  |                          77 |            0 |              77 |                 0 |
| Skill debugging (userSettings)                                                            |                          73 |            0 |              73 |                 0 |
| Skill screens (userSettings)                                                              |                          62 |            0 |              62 |                 0 |
| Skill test-speed-audit (userSettings)                                                     |                          83 |            0 |              83 |                 0 |
| Skill frontend-design:frontend-design:frontend-design (plugin)                            |                          80 |            0 |              80 |                 0 |
| Skill typesafe:typesafe:typesafe-ai (plugin)                                              |                         228 |            0 |             228 |                 1 |
| Skill figma:figma:figma-3d-transforms (plugin)                                            |                         138 |            0 |             138 |                 0 |
| Skill figma:figma:figma-code-connect (plugin)                                             |                          92 |            0 |              92 |                 0 |
| Skill figma:figma:figma-code-workflows (plugin)                                           |                         161 |            0 |             161 |                 0 |
| Skill figma:figma:figma-create-new-file (plugin)                                          |                          65 |            0 |              65 |                 0 |
| Skill figma:figma:figma-design-to-code (plugin)                                           |                         181 |            0 |             181 |                 0 |
| Skill figma:figma:figma-generate-design (plugin)                                          |                         330 |            0 |             330 |                 0 |
| Skill figma:figma:figma-generate-diagram (plugin)                                         |                         270 |            0 |             270 |                 0 |
| Skill figma:figma:figma-generate-library (plugin)                                         |                         250 |            0 |             250 |                 0 |
| Skill figma:figma:figma-generative-plugins (plugin)                                       |                          84 |            0 |              84 |                 0 |
| Skill figma:figma:figma-implement-motion (plugin)                                         |                         135 |            0 |             135 |                 0 |
| Skill figma:figma:figma-shaders (plugin)                                                  |                          92 |            0 |              92 |                 0 |
| Skill figma:figma:figma-spec (plugin)                                                     |                          89 |            0 |              89 |                 0 |
| Skill figma:figma:figma-swiftui (plugin)                                                  |                         211 |            0 |             211 |                 0 |
| Skill figma:figma:figma-use (plugin)                                                      |                         188 |            0 |             188 |                 0 |
| Skill figma:figma:figma-use-figjam (plugin)                                               |                          65 |            0 |              65 |                 0 |
| Skill figma:figma:figma-use-motion (plugin)                                               |                         109 |            0 |             109 |                 0 |
| Skill figma:figma:figma-use-slides (plugin)                                               |                          65 |            0 |              65 |                 0 |
| Skill cowork-plugin-management:cowork-plugin-management:cowork-plugin-customizer (plugin) |                         110 |            0 |             110 |                 0 |
| Skill cowork-plugin-management:cowork-plugin-management:create-cowork-plugin (plugin)     |                         131 |            0 |             131 |                 0 |
| Skill ostack:ostack:decision-room (plugin)                                                |                         175 |            0 |             175 |                 0 |
| Skill ostack:ostack:unpack (plugin)                                                       |                         154 |            0 |             154 |                 0 |
| Skill ostack:ostack:whats-bothering-you (plugin)                                          |                         159 |            0 |             159 |                 0 |
| Skill dataviz (built-in)                                                                  |                         482 |            0 |             482 |                 0 |
| Skill update-config (built-in)                                                            |                         236 |            0 |             236 |                 0 |
| Skill keybindings-help (built-in)                                                         |                          83 |            0 |              83 |                 0 |
| Skill code-review (built-in)                                                              |                         331 |            0 |             331 |                 0 |
| Skill simplify (built-in)                                                                 |                          63 |            0 |              63 |                 0 |
| Skill fewer-permission-prompts (built-in)                                                 |                          64 |            0 |              64 |                 0 |
| Skill loop (built-in)                                                                     |                         115 |            0 |             115 |                 0 |
| Skill schedule (built-in)                                                                 |                         127 |            0 |             127 |                 0 |
| Skill claude-api (built-in)                                                               |                         361 |            0 |             361 |                 0 |
| Skill workflow-authoring (built-in)                                                       |                          84 |            0 |              84 |                 0 |
| Skill run (built-in)                                                                      |                         123 |            0 |             123 |                 0 |
| Skill plugin-authoring (built-in)                                                         |                          89 |            0 |              89 |                 0 |
| Skill init (built-in)                                                                     |                          22 |            0 |              22 |                 0 |
| Skill security-review (built-in)                                                          |                          30 |            0 |              30 |                 0 |
| Skill asset-scoring (syncedSkills)                                                        |                         221 |            0 |             221 |                 0 |
| Skill built-in-browser (syncedSkills)                                                     |                         285 |            0 |             285 |                 0 |
| Skill chrome-browser (syncedSkills)                                                       |                         262 |            0 |             262 |                 0 |
| Skill computer-use (syncedSkills)                                                         |                         322 |            0 |             322 |                 0 |
| Skill anthropic-skills:deep-research (syncedSkills)                                       |                         201 |            0 |             201 |                 0 |
| Skill docs (syncedSkills)                                                                 |                         343 |            0 |             343 |                 0 |
| Skill docx (syncedSkills)                                                                 |                         320 |            0 |             320 |                 0 |
| Skill evaluator-review (syncedSkills)                                                     |                         188 |            0 |             188 |                 0 |
| Skill google-workspace (syncedSkills)                                                     |                         330 |            0 |             330 |                 0 |
| Skill import-memory (syncedSkills)                                                        |                          58 |            0 |              58 |                 0 |
| Skill pdf (syncedSkills)                                                                  |                         154 |            0 |             154 |                 0 |
| Skill pptx (syncedSkills)                                                                 |                         328 |            0 |             328 |                 0 |
| Skill skill-creator (syncedSkills)                                                        |                         118 |            0 |             118 |                 0 |
| Skill anthropic-skills:socratic-tutor (syncedSkills)                                      |                          11 |            0 |              11 |                 0 |
| Skill xlsx (syncedSkills)                                                                 |                         324 |            0 |             324 |                 0 |
| Memory file ~/.claude/CLAUDE.md                                                           |                          31 |            0 |               - |                 - |
| Memory file ~/Projects/agent-os/instructions/AGENTS.md                                    |                        2517 |            0 |               - |                 - |

| Left out of a lane                           | Saving a call | Saving a day | Schema         |
| -------------------------------------------- | ------------: | -----------: | -------------- |
| Workflow                                     |          1982 |      5307796 | schema removed |
| SendMessage                                  |            73 |       195494 | schema removed |
| ListAgents                                   |           409 |      1095302 | schema removed |
| WebSearch                                    |           141 |       377598 | schema removed |
| WebFetch                                     |           601 |      1609478 | schema removed |
| Edit                                         |           354 |       948012 | schema removed |
| Write                                        |           239 |       640042 | schema removed |
| MultiEdit                                    |             0 |            0 | schema removed |
| NotebookEdit                                 |             7 |        18746 | schema removed |
| EnterPlanMode                                |            14 |        37492 | schema removed |
| ExitPlanMode                                 |            14 |        37492 | schema removed |
| includeGitInstructions: false                |           357 |       956046 | setting        |
| disableBundledSkills: true                   |         -4005 |    -10725390 | setting        |
| refused set (after), read-only step, Web off |          6537 |     17506086 | schema removed |

Built-in calls by role, last 1 day(s); a refused call is not counted. Refused but used: none.

| Built-in      | implement | plan | review | unknown | Refused on      |
| ------------- | --------: | ---: | -----: | ------: | --------------- |
| Agent         |        17 |    2 |      0 |       0 | -               |
| Bash          |      1033 |  126 |    175 |       0 | -               |
| Edit          |       817 |    0 |      0 |       0 | read-only steps |
| EnterPlanMode |         0 |    0 |      0 |       0 | read-only steps |
| ExitPlanMode  |         0 |    0 |      0 |       0 | read-only steps |
| Glob          |         5 |    6 |      6 |       0 | -               |
| Grep          |       249 |  248 |    208 |       0 | -               |
| ListAgents    |         0 |    0 |      0 |       0 | every step      |
| MultiEdit     |         0 |    0 |      0 |       0 | read-only steps |
| NotebookEdit  |         0 |    0 |      0 |       0 | read-only steps |
| Read          |       284 |  169 |    115 |       0 | -               |
| SendMessage   |         0 |    0 |      0 |       0 | every step      |
| Skill         |         0 |    8 |     17 |       0 | -               |
| ToolSearch    |        37 |    3 |      0 |       0 | -               |
| WebFetch      |         0 |    0 |      0 |       0 | Web off         |
| WebSearch     |         0 |    0 |      0 |       0 | Web off         |
| Workflow      |         0 |    0 |      0 |       0 | every step      |
| Write         |        51 |    0 |      0 |       0 | read-only steps |

<!-- lane-context:end -->

**Saving per call for each server or connector turned off.** The run above measured each server's delta as 0 or
-90, which can't be a saving: every one of their tools is deferred, so a call pays only for the list of tool names,
and a one-turn run doesn't see that list change. Until a rerun reads them, this is what turning each one off saves
a call, by character count (each full `mcp__<server>__<tool>` name / 4, the "name list est." the script now prints
beside its delta). The tool names are the ones the plan login's lanes listed on 2026-11-30. The schemas' size is
what a call pays only once a lane loads one of the server's tools, which none did in the last 24 hours.

| Server or connector       | Tools | Saving per call (est.) | Schemas if loaded | Lane calls (24 h) |
| ------------------------- | ----: | ---------------------: | ----------------: | ----------------: |
| claude_ai_Linear          |    70 |                    693 |            39,120 |                 0 |
| plugin_figma_figma        |    51 |                    566 |            49,526 |                 0 |
| claude_ai_Zoom_for_Claude |    24 |                    327 |            49,531 |                 0 |
| claude_ai_Gmail           |    30 |                    282 |            28,578 |                 0 |
| claude_ai_Google_Drive    |    15 |                    172 |            10,662 |                 0 |
| claude_ai_Google_Calendar |     9 |                    102 |            10,222 |                 0 |
| claude_ai_Claude_Docs     |     8 |                     71 |             2,183 |                 0 |
| claude_ai_Orgtools        |     7 |                     68 |             5,160 |                 0 |
| plugin_context7_context7  |     2 |                     24 |             2,062 |                 0 |
| claude_ai_Ampsio          |     1 |                      8 |                73 |                 0 |
| All ten                   |   217 |                  2,313 |           197,117 |                 0 |

A skill's saving is its listing, measured (the "Saving per call" column above), and its call count is real: the
script compares bare names, and of the 25 Skill-tool calls in the last day the only one to a listed skill was
typesafe-ai's. The rest were the harness's own planning and review skills, which the listing doesn't hold.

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

| Piece (transcript name)     | Source in the code                                                                                                                                                                                                                                                                                | Whose                                  | Cut here                                                                                    | Tokens, before → after                                                                                                                                                                                                                                                                                    | Saving per call / per day |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Claude Code's system prompt | the SDK's custom prompt: empty for a lane with no setup (`laneOptions`)                                                                                                                                                                                                                           | Claude Code                            | none                                                                                        | 787 → 787                                                                                                                                                                                                                                                                                                 | none                      |
| Built-in tool schemas       | Claude Code; a lane sets no `tools` option, so every built-in loads                                                                                                                                                                                                                               | Claude Code                            | none                                                                                        | 15,783 → 15,783                                                                                                                                                                                                                                                                                           | none                      |
| Sandbox `disallowedTools`   | `LANE_DISALLOWED_TOOLS` and the `Read(...)` rules `createLaneSandbox` adds (`sandbox/lane-sandbox.ts`); a disallowed tool's schema is left out. Measured with the sandbox text before; the script now reports it as its own row                                                                   | Claude Code, from 10db's profile       | none                                                                                        | −1,742, measured in its own row                                                                                                                                                                                                                                                                           | none                      |
| Auto memory                 | Claude Code loads it whatever `settingSources` says; a lane's settings set `autoMemoryEnabled: false` (`laneOptions`). The script measures it by leaving it on in one variant                                                                                                                     | builder's setup                        | off for lanes                                                                               | measured next run → 0                                                                                                                                                                                                                                                                                     | the whole row             |
| `sandbox_instructions`      | Claude Code prints `buildLaneProfile`'s settings: the first 50 entries of each list, then "… and N more". Most of the text was `versionsAccess` in `sandbox/toolchain-reads.ts`: it now opens mise's versions by read pattern, each alias as one entry, and keeps only the denies a grant reaches | Claude Code, from 10db's profile       | each version once by real path, aliases as single entries, denies only where a read reaches | 5,220 → 4,742, both measured by `measure:lane-context` on the plan login (with auto mode), on #1088's merge and on #1091's. The read-pattern grants that followed cut the lists again (allowRead 157 → 40, denyRead 31 → 37, denyWrite 18, as the script printed them); their tokens are not measured yet | 478 / 2.4M                |
| Harness plugin              | `packages/harness/plugin`: 5 skills, 5 personas, loaded by `resolveHarnessDir()`                                                                                                                                                                                                                  | 10db                                   | none (small, and every lane uses it)                                                        | 196 → 196                                                                                                                                                                                                                                                                                                 | none                      |
| 10db's MCP tools            | `mcp/server.ts` `laneTools`, `TOOL_DESCRIPTIONS` (`mcp/tools.ts`), `PLAN_TOOL_DESCRIPTIONS`, `McpToolInputs` (`packages/contracts/src/mcp-tools.ts`); `buildMcpServers` in `sessions/claude-session.ts` no longer loads the whole server                                                          | 10db                                   | 6 load; the rest wait behind tool search                                                    | 11,565 → 4,435                                                                                                                                                                                                                                                                                            | 7,130 / 36.0M             |
| Brief (first user prompt)   | `buildSessionPrompt` in `briefing/prompts.ts`; its loaded line `session-setup/loaded-line.ts` and its note `session-setup/left-out.ts`, called from `runner.ts` and `shape-session-tools.ts`                                                                                                      | 10db                                   | left-out paths named once, expected ones folded                                             | 11,088 → 10,558                                                                                                                                                                                                                                                                                           | 530 / 2.7M                |
| `prompt_snapshot`           | `setupPromptText` (`sessions/setup-prompt.ts`) over `readInstructions` (`session-setup/instructions.ts`): the repo's `AGENTS.md`, `.claude/rules`, the builder's `~/.claude/CLAUDE.md`, and `SKILL_NAMES_LINE`                                                                                    | builder's setup (the repo's and yours) | none                                                                                        | 8,238 → 8,238                                                                                                                                                                                                                                                                                             | none                      |
| `skill_listing`             | the builder's skills (`session-setup/builder-skills.ts`), plugins (`installed-plugins.ts`) and project skills (`project-definitions.ts`), plus the harness's                                                                                                                                      | builder's setup                        | none (yours to turn off)                                                                    | part of 10,766                                                                                                                                                                                                                                                                                            | none                      |
| `deferred_tools_delta`      | Claude Code lists every deferred MCP tool by name: the builder's servers (`your-mcp-*.ts`, `plugin-mcp.ts`) and connectors (`sessions/claude-connectors.ts`). 10db's deferred names are counted in its own row                                                                                    | builder's setup                        | none (yours to turn off)                                                                    | part of 10,766                                                                                                                                                                                                                                                                                            | none                      |
| `mcp_instructions_delta`    | each MCP server's instructions: the builder's servers and claude.ai connectors. 10db's server sends none                                                                                                                                                                                          | builder's setup                        | none (yours to turn off)                                                                    | 2,800 (est., char/4)                                                                                                                                                                                                                                                                                      | none                      |
| `agent_listing_delta`       | the repo's `.claude/agents` and plugin agents                                                                                                                                                                                                                                                     | builder's setup                        | none                                                                                        | 1,100 (est., char/4)                                                                                                                                                                                                                                                                                      | none                      |
| **All measured pieces**     |                                                                                                                                                                                                                                                                                                   |                                        |                                                                                             | **62,005 → 54,345**                                                                                                                                                                                                                                                                                       | **7,660 / 38.7M**         |

The last two builder rows were not measured on their own: the one-turn run reported no server
instructions and no agents, so they keep the task's character counts and stay out of the total.

The brief measured is the newest lane's brief in the transcripts, with its left-out text in the old
form and in the new one. The 10db tools' "after" figure includes the names of the deferred tools.

## Instructions per lane call

The `prompt_snapshot` row: `readInstructions` over this repo with the default switches, then
`setupPromptText`.

| When   | Tokens per call | How                                                                 |
| ------ | --------------: | ------------------------------------------------------------------- |
| Before |           8,238 | measured (`measure:lane-context`, the plan login)                   |
| After  |     about 7,500 | estimate: the root `AGENTS.md` fell from 16,927 to 13,968 bytes, /4 |

- **Where the cut comes from.** Only `AGENTS.md`: its git-guard detail (the discard and `branch -D`
  exceptions, how a bare push is judged, the subagent and away denies, the guard's other asks and its
  off switch) moved verbatim to `tests/repo/AGENTS.md`, which 10db's reader does not inline and Codex
  loads only for work under `tests/repo`. This repo's two rules have no `paths:` and no file has a block
  comment, so those two changes cut nothing here; they cut a project whose rules are path-scoped.
- **The estimate is replaced by the next run.** A lane can't read the Claude login, so the after
  figure is bytes / 4. The builder's next `measure:lane-context --usage --write` measures it.
- **An unsandboxed lane loaded the rules twice.** It passes `settingSources: ['project']`, so Claude Code
  loaded CLAUDE.md and `.claude/rules` itself, on top of 10db's inlined text and even with the Project
  instructions switch off. Here that was the two rules, 5,522 bytes (about 1,400 tokens) more per call.
  A lane's env now sets `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`; a sandboxed lane loads no settings and was
  never affected.
- **The `@` import stays unexpanded.** The builder's `~/.claude/CLAUDE.md` is one `@` line naming their
  agent-os `AGENTS.md` (about 2,500 tokens). 10db's reader does not expand imports, so a lane gets the
  pointer only. Expanding it adds those tokens to every call, so it is the builder's call.
- **Codex** reads the same filtered text through `codexDeveloperInstructions`, and loads no `AGENTS.md`
  of its own in an untrusted lane, so it gets the same cut.

## What is not cut, and why

- **The sandbox text, in part.** The profile now grants each mise version's files once, by real path,
  and each alias link (`1`, `1.7`, `latest`) as one entry. Seatbelt matches canonical paths, so a read
  or deny spelled through an alias link never took effect, and dropping it grants nothing new. denyRead
  keeps only the secrets a grant reaches; on macOS a granted link (`/tmp`, an alias) reaches only
  itself. On the builder's Mac (2026-11-29, `buildLaneProfile` over the real home and the 10db checkout,
  no setup) denyRead went from 130 entries to 31 and allowRead from 343 to 157. The script prints each
  list's length. Its tokens, measured: 5,220 before and 4,742 after.
- **Toolchain grants by read pattern** (`decisions/2026-11-30-mise-versions-open-by-a-wildcard.md`).
  Of the 157 allowRead entries, about 22 were the base profile, 2 the installs listings, about 97 mise's
  (8 backend records, 31 alias links, 58 version entries over 15 versions) and about 36 PATH-entry
  files. mise's versions now open by `<installs>/*/*/[S]**`, a few `<start>**` patterns and
  `<installs>/*/*`, with `lib` granted by name per real version; each PATH entry's files by one
  `<entry>/[S]*`. Before: allowRead 157, denyRead 31. After, as `measure:lane-context` printed them on the
  builder's Mac (the decision's live run): allowRead 40, denyRead 37 and denyWrite 18, all under 50.
  denyRead rose by 6 because each real version's `lib` is granted by name and its npmrc denied. The
  token figure after the wildcard is not measured: a lane can't read 10db's pinned Claude Code or the
  login, so a run on the builder's login owes it. Codex prints no 50-entry list, so
  the saving is Claude's alone. A lane with plugin and skill reads prints about 46 allowRead entries, so
  the headroom is about 4; past 50 the cost is tokens, not access. The check is
  `test/gate-toolchains.seatbelt.test.ts`: its list-ceiling cases cover allowRead, denyRead, denyWrite and
  allowWrite on a fake home and, over the builder's home, `forSession` with every worktree. It runs on
  the Mac, outside `make gate`.
- **The index-mode brief** (`TENDB_LANE_BRIEF=index`) stays off. Its decision says it waits for the
  Careful eval to hold, and that eval needs a real model run. A follow-up runs it.
- **The builder's setup.** AGENTS.md says the builder's setup comes along by default and the builder
  turns things off. The script measures each item and how often lanes called it, and Settings › Trust
  switches each one off for a project (see the brief).
- **The tool descriptions' and the brief's wording.** Rewording them needs the eval. Deferring tools
  needs none, because the text that loads is unchanged.

## Built-in tools a lane starts without

`laneRefusedTools` (`apps/daemon/src/permissions/lane-refused-tools.ts`) names them per step, and
`laneOptions` passes them as the SDK's `disallowedTools`, which its docs say removes a tool "from the
model's context", together with the sandbox's own list (`LANE_DISALLOWED_TOOLS`). It is a denylist, so a
tool a later Claude Code adds still reaches lanes; `guard/reviewed-tools.ts` makes each bump review it.

| Left out                                       | When                                                         | Why                                                                   |
| ---------------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------- |
| Workflow, SendMessage, ListAgents              | every lane step, unless the builder approved a skipped call  | the guard always asks about them (`guard/reviewed-tools.ts`)          |
| WebSearch, WebFetch                            | in a lane while Web is off, unless a skipped call's approved | the guard sends every web call to the broker then (`pre-tool-use.ts`) |
| Edit, Write, MultiEdit, NotebookEdit           | read-only steps                                              | the step changes no file, and the guard refuses each (`judge.ts`)     |
| EnterPlanMode, ExitPlanMode                    | read-only steps                                              | the guard refuses both there; a plan goes through `complete_step`     |
| git guidance (`includeGitInstructions: false`) | every step                                                   | lanes commit only through 10db's `commit` tool                        |

A Workbench pass, where the builder answers cards, keeps the first two rows' tools
(`decisions/2026-11-30-a-session-keeps-a-tool-a-card-or-an-approved-call-can-run.md`).

Never left out: ToolSearch (without it every MCP tool loads up front, far more than this saves), Skill,
Agent, Bash, Read, Grep, Glob, Monitor and the Task tools. No harness skill names a left-out tool, and the
repository tracks no notebooks.

The measured saving per tool is in the "Left out of a lane" table between the `lane-context` markers above
(token counts from `getContextUsage`, one day of calls by role). The table below is the before-run's
estimate and stays for comparison.

### What a lane shows from inside (before)

The lane that made this change ran on the installed daemon, so it is a "before" lane: sandboxed, Claude
Code 2.1.302, tool search on. Its own tool list is the request it was sent. Tokens here are characters
divided by four, an estimate, except the bundled skills. The measured figures replace these in the brief.

| Built-in or setting                                               | In the lane's request before        | Saving a call when left out |
| ----------------------------------------------------------------- | ----------------------------------- | --------------------------: |
| Workflow                                                          | full schema, about 6,200 characters |                 about 1,550 |
| ListAgents                                                        | full schema, about 900 characters   |                   about 225 |
| Edit (read-only steps)                                            | full schema, about 1,050 characters |                   about 260 |
| Write (read-only steps)                                           | full schema, about 650 characters   |                   about 160 |
| SendMessage, NotebookEdit, EnterPlanMode, ExitPlanMode, WebSearch | deferred: a name each               |                  a few each |
| WebFetch, MultiEdit                                               | not in this Claude Code's lane list |                           0 |
| bundled skills (14 in the listing; kept)                          | listed                              |     -4,005 (measured, kept) |
| git guidance in Bash's description                                | about 450 characters                |                   about 110 |

The bundled skills' 2,210 is the listing's size; the measured difference of a start with them off is -4,005, so
lanes keep them (`decisions/2026-11-30-lanes-keep-claude-codes-bundled-skills.md`). Without them, an edit step
saves about 1.9k a call and a read-only step about 2.3k, most of it Workflow. The git guidance is far below the 1-2k first guessed: with a custom system prompt Bash carries
only a short Git section.

**A disallowed name removes the schema.** The same lane was started with the sandbox's own
`disallowedTools` (`LANE_DISALLOWED_TOOLS`: EnterWorktree, ExitWorktree, CronCreate, CronDelete, CronList,
ScheduleWakeup, RemoteTrigger, PushNotification). None of the eight is in its loaded tools or in its list
of deferred names, while built-ins nothing disallowed (Monitor, the Task tools, NotebookEdit) are in the
deferred list. That is one lane's own request on the pinned Claude Code, with tool search on, and it
matches the SDK's doc. It is not yet the script's count on the new names.

### No session loses a tool a call to it could run in

A name is on a session's list only where no call to it could run there. The guard (`judgePreToolUse`)
refuses the write and plan-mode tools on a read-only step. It sends Workflow, SendMessage and ListAgents,
and the web tools while Web is off, to a card. A card runs a call in two ways only: someone answers it
(a Workbench pass, where the builder is present), or the builder approves the skipped call with Run these
now and the lane, started again, runs it by its exact key. So a pass keeps the card tools, and a lane
keeps the tool of each skipped call approved for its task (`approvedSkipsForTask`). A lane is never
attended, so it skips any other card call before the broker sees it, and the broker's stored "always
allow" rules can't let it run either. A test in `guard/pre-tool-use.test.ts` holds this for every step, Web
setting, judge, and attended or not: for each listed name the session's answer is a refusal.

That test moved EnterPlanMode and ExitPlanMode: the guard leaves them to the classifier on an edit step, so
an implementer could have called them, and they stay there. They are deferred, so they cost only their
names.

**The call on edit steps.** EnterPlanMode, ExitPlanMode and NotebookEdit stay offered on an edit step
(about 14, 14 and 7 tokens). The one-day count shows no implementer calling them, but dropping them saves
about 35 tokens a call and is a hard stop for any call an implementer did make. They come off an edit step's
list, in `laneRefusedTools` (the one source) with `rules.test.ts` changed in the same commit, only once a
`--days 7` run shows no implementer used them.

### Every tool a lane called is still offered to its role

A call that ran is one of three kinds, and each keeps its tool. A call the guard allows names a tool that is
never listed for that step. A call that ran on a card the builder answered ran in a pass, which keeps every
card tool. A call that ran by an approved skip keeps its tool on that task's next start. So no tool a role
called, last week or any week, is left off that role's start. The one-day counts in the "Built-in calls by
role" table agree: no role called a refused tool.

| Role (step)        | Left out in a lane                                                               | The guard's answer there, so the lane runs no call to it | Calls in one day | Every tool the role called is still offered                           |
| ------------------ | -------------------------------------------------------------------------------- | -------------------------------------------------------- | ---------------: | --------------------------------------------------------------------- |
| implement (edit)   | Workflow, SendMessage, ListAgents; WebSearch, WebFetch with Web off              | a card, which a lane skips                               |                0 | yes: it called Agent, Bash, Edit, Glob, Grep, Read, ToolSearch, Write |
| plan (read-only)   | the above, and Edit, Write, MultiEdit, NotebookEdit, EnterPlanMode, ExitPlanMode | refused (writes and plan mode), a skipped card (rest)    |                0 | yes: it called Agent, Bash, Glob, Grep, Read, Skill, ToolSearch       |
| review (read-only) | the same as plan                                                                 | the same as plan                                         |                0 | yes: it called Bash, Glob, Grep, Read, Skill                          |

A card tool comes back for a task when the builder approves a skipped call of it. The guard test
(`guard/pre-tool-use.test.ts`, "starts a session without a tool only where no call to it could run") fails
if a listed name is one a session could run. `rules.test.ts` pins the read-only list (every role but
implement is read-only, `routing/plan-steps.ts`), the pass and approved-call cases, and keeps ToolSearch and
Skill on every step. The seven-day count below checks the same thing from the transcripts.

### What is measured, and what a seven-day run still owes

The script measures each name and setting on its own against the sandboxed lane, then the read-only
refused set with both settings ("refused set (after)"). For each refused name it checks Claude Code's own
listing (`systemTools` and `deferredBuiltinTools` from `getContextUsage`) and writes "schema removed" or
"still loaded". With `--usage --days n` it counts each built-in a lane called, by the role in its brief,
not counting calls the guard refused, and names any refused tool a role still used.

- **Measured (plan login, one day of transcripts):** every refused name shows "schema removed", so the
  denylist is enough and the SDK `tools` fallback is not needed. Each name's saving is in the table above.
  No role called a refused tool.
- **Owed:** the same run over seven days, which the lane's sandbox can't make (it can't read 10db's pinned
  Claude Code, the login or `~/.claude/projects`):
  `TENDB_LIVE_CLAUDE=1 pnpm --filter @10db/daemon measure:lane-context --usage --days 7 --write`. It writes
  only between the `lane-context` markers. If a name ever shows "still loaded", the fallback is the SDK's
  `tools` option built from a pinned built-in list beside `CLAUDE_TOOLS_REVIEWED`, minus the refused names.
  If a role used a refused tool, it comes off that role's list.

## A real lane's first call

One table per login, written by `measure:lane-context --usage --write` from a one-turn run of the whole lane:
tools deferred as a lane has them, the instructions snapshot, the real brief, auto memory off. "Not in any
category" is the first response's input less what Claude Code's count holds, and is the part to keep under 2k.
The deferral shows in the tool counts: the same six 10db tools loaded and the rest deferred, on every login,
and a first call within 2k of the plan's. Until a login has been run, its block says so.

Plan:

<!-- lane-start:plan:begin -->

Measured on claude-opus-5-5 (plan login), auto mode, 2026-11-30. MCP tools: 6 loaded, 14 deferred.

| Category (Claude Code's count)                               |    Tokens |
| ------------------------------------------------------------ | --------: |
| System prompt                                                |      7417 |
| System tools                                                 |      7662 |
| MCP tools                                                    |      4155 |
| Skills                                                       |      2379 |
| Messages                                                     |     14911 |
| **Counted by category**                                      | **36524** |
| **First response's input**                                   | **36524** |
| **Not in any category**                                      |     **0** |
| Median first call, 176 lane transcripts of the last 1 day(s) |     55753 |
| Median first call, 0 of them on Bedrock model ids            |         0 |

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
- **ChatGPT/Codex plan.** Codex ignores `_meta` and defers MCP tools by itself, all of them, 10db's six
  included. A lane on a model in Codex's catalog starts with no 10db tool schema and looks a tool up when it
  needs one, so 10db gives Codex no smaller set
  (`decisions/2026-12-06-10db-leaves-codex-tool-deferral-to-codex.md`). The brief's shorter left-out text
  applies to every provider.
- **OpenRouter** (runs on Codex). An OpenAI model is deferred the same way. A model Codex's catalog does not
  list gets every 10db tool in full and lacks the saving
  (`decisions/2026-12-07-10db-keeps-every-tool-on-a-model-codex-does-not-list.md`).
- **Telling Codex an unlisted model has tool search** (2026-12-07, the same set-up, with
  `model_catalog_json`). With an entry for `deepseek/deepseek-v4` copied from `gpt-5.5`:
  `supports_search_tool: true` put 0 of 11 schemas in the first request and offered `tool_search`, and a
  deferred tool the fake model called ran; `false` put all 11 there. Under that file, which lists DeepSeek
  alone, `openai/gpt-5.5` and Qwen3 Coder got 11 of 11. The fake endpoint accepts anything, so this says
  nothing about what OpenRouter accepts.
- **How the Codex lines were measured** (2026-12-06). The pinned Codex 0.174.0 ran `codex exec` against a
  local fake Responses endpoint and a fake `10db` MCP server with 11 tools, and the first request was read.

  | Provider and model                              | 10db tools in the first request | How the lane gets one |
  | ----------------------------------------------- | ------------------------------: | --------------------- |
  | OpenAI, `gpt-5.5`                               |                         0 of 11 | `tool_search`         |
  | OpenAI, `gpt-6.2-sol` (Code Mode)               |                         0 of 11 | `ALL_TOOLS`           |
  | OpenRouter, `openai/gpt-5.5`                    |                         0 of 11 | `tool_search`         |
  | OpenRouter, `openai/gpt-6.2-sol`                |                         0 of 11 | `ALL_TOOLS`           |
  | OpenRouter, `deepseek/deepseek-v4`, Qwen3 Coder |                        11 of 11 | loaded                |

  The OpenAI rows used an API key, not a ChatGPT sign-in, so a model list the sign-in fetches was not tested.
  No tokens were counted. 10db adopts later Codex releases of the same major by itself, so these lines hold
  for 0.174.0 only.

- **Auto memory.** Claude Code only. Codex has none, so a Codex lane loads nothing of the kind.
- **Built-ins a lane starts without.** Claude plan and Claude through Bedrock or an API key: applies, the
  same set. ChatGPT/Codex plan: Codex ignores Claude's tool options, so a Codex lane keeps its whole tool
  set, read-only steps included; its sandbox and guard still refuse what they refused before. What it
  lacks is the saving, and no per-step tool limit.
