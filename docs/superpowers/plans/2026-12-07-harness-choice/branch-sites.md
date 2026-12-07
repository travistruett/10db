# Branch-site inventory: Provider and Claude-vs-Codex account kinds

Taken at `885b0e774`. Re-grep before editing, because line numbers move.

**Paths** are relative to `apps/daemon/src` unless they start with `desktop:` (`apps/desktop/src/views`) or
`db:` / `contracts:` (`packages/*/src`).

**Marks:**
- ⚠C: a new harness silently gets Claude's behaviour.
- ⚠X: it silently gets Codex's behaviour.
- ⚠N: the feature is silently dropped for it.
- ⚠k: a new account kind silently gets one side.
- K: the kind stands in for the harness.

**Fix classes:**
- **a**: a table or exhaustive switch.
- **b**: a trait in `HARNESS_TRAITS`, or an existing capability.
- **c**: behind the adapter.

**Single-harness files, left as they are:**
- `sessions/claude-*.ts`
- `sessions/codex-*.ts`
- `sessions/full-access.ts`

**Already safe** (typecheck or lint fails for a new value):
- `Record<Provider, …>` tables:
  - `sessions/capabilities.ts:76`
  - `sessions/routed-adapter.ts:9` (`main.ts:164`)
  - `sessions/account-check.ts:68`
  - `inbox/read-request.ts:64`
  - `inbox/permission-broker.ts:280`
  - `catalogue/join.ts:8`
  - `radar/recommend.ts:166`
- Exhaustive switches on `Provider`:
  - `linear/sign-in-needed.ts:13`
  - `briefing/prompts.ts:673`, `:693`
  - `sandbox/lane-sandbox.ts:384`
  - `runner.ts:1380`
  - `desktop:settings/accounts/used-by.ts:14`
- `eslint.config.js:73` enforces `@typescript-eslint/switch-exhaustiveness-check` with default options, so a
  `default:` doesn't hide a missing member.

## A. Launch env, config homes, account check (task 1)

| site | check | decides | fix |
|---|---|---|---|
| environment/launch.ts:261 ⚠C | `harness === Codex ? CODEX_HOME… : CLAUDE_CONFIG_DIR…` | agent config dir | b: `traits.home` |
| launch.ts:270 ⚠C | `harness === Codex ? CODEX_LOGIN_VARS` | env unset from the login shell | b: `traits.loginVars` |
| launch.ts:359 ⚠C | `env[harness===Codex?'CODEX_HOME':'CLAUDE_CONFIG_DIR']` | session home var | b: `traits.home.envVar` |
| launch.ts:399 ⚠C | same, for takeover | terminal home var | b: `traits.home.envVar` |
| launch.ts:246 ⚠k | `kind !== CodexSignin` → `claude` sign-in command | sign-in command | a: switch on the sign-in harness |
| launch.ts:337 K | `kind === OpenRouter && configDir===null` | refuse a shared Codex home | a: by kind (credential), keep |
| launch.ts:360–441 K | kind switches setting `CLAUDE_*` env | per-kind env | a: switch on harness first, then kind |
| accounts/account-homes.ts:11 ⚠C | `=== Codex ? 'codex' : 'claude'` | account folder | b: `traits.home.accountFolder` |
| account-homes.ts:28 K | `accountConfigDir(…, Provider.Codex)` for OpenRouter | OpenRouter home | a: the sign-in harness |
| sessions/account-check.ts:129 ⚠k | `kind === CodexSignin ? chatgptIdentity : email` | identity shape | a: switch on kind |
| account-check.ts:144 ⚠k | `codex ? 'chatgpt' : 'firstParty'` | which login means signed out | a: switch on harness |
| sessions/fake-adapter.ts:281 ⚠C | `spec.harness === Codex ? authUrl : null` | fake login URL | a: switch |
| daemon/start.ts:2625 ⚠C | `sessionConfigDir(requireHarness(row)…)` | takeover dir | via launch.ts:261 |

## B. Lanes, briefing, sandbox, Plan, pictures (task 2)

| site | check | decides | fix |
|---|---|---|---|
| runner/runner.ts:3983 ⚠C | `readsPictureFiles = provider === Codex` | pictures as files | b: `picturesAsFiles` |
| runner.ts:4166 ⚠C | `agent.harness === Codex ? {tempRoot}` | lane temp root | b: `ownTempRoot` |
| runner.ts:4593 ⚠C | `provider === Codex ? {skillBodies}` | skills inlined | b: `skills` |
| runner.ts:4929 ⚠C | `provider === Codex ? {showImages}` | tool pictures steered | b: `steersToolImages` |
| runner.ts:4109 K | `kind === ClaudeSubscription` startGate | serial starts | K: credential (one plan login), keep as kind |
| runner.ts:4243 K | claudeConnectors by ClaudeSubscription | connectors | b: `claudeAiConnectors` && kind |
| runner.ts:5408 K | onPlanMeter ClaudeSubscription | plan meter | K: credential, keep |
| briefing/prompts.ts:604 ⚠C | `provider === Codex ? +CODEX_IMAGE_SENTENCE` | browser rule text | b: `picturesAsFiles` |
| prompts.ts:864 ⚠X | `provider !== Claude` → all rules | refusal-covered rules | b: `refusalsExplainRules` (unclear) |
| prompts.ts:1199 ⚠C | `codex = provider === Codex` | skill bodies, and a tool-name note | b: `skills` for the bodies; a: switch for the note |
| session-setup/loaded-line.ts:44 ⚠C | `=== Codex ? 'the skills of '` | wording | b: `skills` |
| sandbox/lane-sandbox.ts:461 ⚠C | `input.provider ?? Provider.Claude` | default harness | a: make `provider` required |
| shape/agent-models.ts:11 ⚠C | `harness === Codex return []` | Agent-tool models | b: existing `capabilities.subagents` |
| shape/plan-parts.ts:246 ⚠C | `provider !== Codex` → raw PDF | PDF handling | b: `readsRawPdf` |
| db:store/task-screens.ts:437 ⚠C | SQL `sessions.provider = Codex` | before-rule writers | b: pass the providers whose `reportsWriteTools` is false (unclear) |
| daemon/shape-session-tools.ts:346, :606 ⚠C | Codex → tempRoot | Plan temp root | b: `ownTempRoot` |
| shape-session-tools.ts:520 ⚠X | `claude = harness === Claude` | relay setup / broker (relay is also `input.relay` for a Claude session on another folder, :500-503) | a: switch on harness (unclear) |
| shape-session-tools.ts:608 ⚠C | `else if harness===Codex throw`, in `createReporterPreparer`, the Linear reporter, not Plan | **a reporter runs with no lane sandbox** | b: `toollessRunsUnsandboxed` |

## C. Chat (task 3)

| site | check | decides | fix |
|---|---|---|---|
| chat/hooks.ts:356 | `catch → Provider.Claude` | fallback provider | a: name it, or refuse |
| hooks.ts:543 ⚠N | `fullAccess && harness === Claude` | Claude Full access | a: switch on harness (unclear) |
| hooks.ts:557–558 ⚠N | `fullCodex = … === Codex` | Codex Full access | a: same switch |
| hooks.ts:597 ⚠C | `codexChat = harness === Codex` | escalation line | b: `escalatesOutsideSandbox` |
| hooks.ts:702 ⚠C | `harness === Codex ? showImages` | tool pictures | b: `steersToolImages` |
| hooks.ts:788 K | ClaudeSubscription connectors | connectors | b: `claudeAiConnectors` && kind |
| hooks.ts:825 ⚠X | `harness === Claude \|\| switches.web` | web needs the switch | b: `searchRuns` (unclear) |
| hooks.ts:837 ⚠C | `judge===Native \|\| harness===Codex` | web allowed | b: `searchRuns` |
| hooks.ts:947 ⚠C | Codex && !web → deny | Web switch refusal | b: `searchRuns` |
| chat/prompt.ts:39 | `agent === 'claude' ? … : codex text` | Full access prompt | a: `Record<Provider,string>` |
| daemon/start.ts:2507 ⚠C | `requireHarness === Codex` notes | Full access notes | a: switch |
| start.ts:2427 K | AnthropicApiKey keyInEnv | Claude Full access | K: credential, keep |

## D. MCP connect, sign-ins, Linear (task 4)

| site | check | decides | fix |
|---|---|---|---|
| daemon/connect-service.ts:90 ⚠C | `harness===Codex \|\| !CodexConfig` | sources read | a: switch |
| connect-service.ts:155 ⚠C | `Codex ? AgentTool.Codex : Claude` | CLI | b: `traits.tool` |
| connect-service.ts:175 ⚠C | `Codex ? noLogin` | env | a: switch |
| connect-service.ts:179 ⚠C | `Codex ? ['mcp','add',…]` | CLI args | a: switch (or adapter) |
| connect-service.ts:225 ⚠C | `Codex ? CodexConfig : ClaudeJson` | config source | a: `Record<Provider,YourMcpSource>` |
| connect-service.ts:269 ⚠C | `!== Codex → ConnectNext.ClaudeCode` | next step | b: `mcpSignIn` |
| daemon/linear-sign-ins.ts:54/65 ⚠C | `harness === Codex` rows | Linear sign-in state | b: `mcpSignIn` |
| linear-sign-ins.ts:86 K | ClaudeSubscription connectors | connector | b: `claudeAiConnectors` && kind |
| daemon/figma-sign-ins.ts:76/88 ⚠C | same as Linear | Figma sign-in | b: `mcpSignIn` |
| figma-sign-ins.ts:103 K | same | connector | b |
| accounts/mcp-sign-ins.ts:239 ⚠C | filter `=== Codex` | who 10db signs in | b: `mcpSignIn` |
| mcp-sign-ins.ts:247/261 K | ClaudeSubscription terminal | steps | b: `claudeAiConnectors` && kind |
| mcp-sign-ins.ts:298 ⚠C | `!== Codex` → Conflict | refusal | b: `mcpSignIn` |
| mcp-sign-ins.ts:156/325 | `harness: Provider.Codex` literal | adapter route | a: the account's sign-in harness |
| linear/lane-reads.ts:83 ⚠X | `=== Claude ? claudeName` | server naming | a: switch |
| linear/reporter-guard.ts:340 ⚠X | `connector && === Claude` | connector prefix | b: `claudeAiConnectors` |
| linear/reporter-owner.ts:137 K | ClaudeSubscription | connector | b |
| daemon/trust-services.ts:304 ⚠C | `=== Codex` skills-only | preview | b: `skills` |
| trust-services.ts:336 K | ClaudeSubscription connectors | preview | b |

## E. Trust, radar, questions (task 3)

| site | check | decides | fix |
|---|---|---|---|
| trust/floor-notice.ts:30 ⚠C | `harness===Codex \|\| !autoModeRuns` | judge floor | b: equals `judge === Tendb`; `floorReason` takes `judge` as an input (`sessions/capabilities.ts` imports `../trust`, so trust can't import capabilities) |
| trust/auto-mode-models.ts:48 K | kind switch | auto mode | K: keep (Claude auto mode per kind) |
| radar/search-mode.ts:20 ⚠C / :25 K | `harness === Codex`; Bedrock | search mode | b: `searchRuns` |
| radar/search-status.ts:24 | `=== Claude ? Native` (model is null here, so capabilities can't answer) | assumed judge | a: switch on harness, same arms |
| radar/owner.ts:232 ⚠C | codexShell | shell commands | a: switch |
| radar/owner.ts:286–290 ⚠C | Codex → webJudge | web judge, installed for Codex only | a: switch on harness (not `capabilities.judge`, which would also install it on a Claude model auto mode doesn't judge) |
| daemon/project-question.ts:113, start.ts:3100 ⚠C | `=== Codex && !codexReady()` | CLI readiness | a: `agentReady(traits.tool)` |
| inbox/permission-broker.ts:492 | `?? Provider.Claude` | name fallback | a: make it required |
| judge/decision-offer.ts:132 | `provider: Provider.Claude` | fallback | a |
| decision-offer.ts:164 ⚠k | Bedrock/CodexSignin/else Anthropic | maker label | a: switch on kind |

## F. Accounts service and cards (task 1)

| site | check | decides | fix |
|---|---|---|---|
| accounts/cards.ts:69 ⚠C | `=== Codex ? 'Codex' : 'Claude Code'` | card label | b: `HARNESS_LABEL` |
| cards.ts:422 ⚠k | CodexSignin ? workspace | confirm text | a: switch on kind |
| accounts/service.ts:289 K | ClaudeSubscription startGate | serial probe | K: credential, keep |
| db:store/accounts.ts:200 ⚠k | ClaudeSubscription email check | identity validation | a: switch on kind |

## G. Desktop (task 5)

| site | check | decides | fix |
|---|---|---|---|
| desktop:radar/assistant-name.ts:25 ⚠C | `=== 'codex' ? 'Codex' : 'Claude'` | assistant name | b: `HARNESS_LABEL` |
| desktop:settings/accounts/identity-check.tsx:122 ⚠C | same | "Starting …" | b: `HARNESS_LABEL` |
| identity-check.tsx:139 ⚠k | CodexSignin ? Workspace | label | a: switch on kind |
| desktop:settings/sign-ins/connect-service-button.tsx:63 ⚠C | `harnessOf === 'codex'` | where sign-in opens | b: a DTO field from `mcpSignIn` |
| desktop:settings/accounts/connect-account.tsx:46 ⚠k | CodexSignin host | login page | a: switch on kind |
| sign-in-steps.tsx:33 ⚠k / :144 K | isCodex; ClaudeSubscription | steps text | a: switch on kind |
| desktop:settings/agent-copies-section.tsx:47 ⚠X | `tool === Claude ? claudeCode : codex` | warning | a: keyed by tool |
| desktop:settings/project-trust-section.tsx:237–238/350 K | OpenRouter, ClaudeSubscription | web row, connectors | a: switch on kind, or a DTO field |
| desktop:settings/general-values.ts:451 | per-harness settings fields | patch | task 8 |

## H. Agent CLI tooling and contracts (task 1)

| site | check | decides | fix |
|---|---|---|---|
| environment/agent-pins.ts:19 | `AgentTool` duplicates Provider | pins | a: `AgentTool` keyed to `Provider` (`satisfies`) |
| environment/system-check.ts:44/49–53/178–185 ⚠N | `=== Claude \|\| Codex`; fixed fields | tool status | a: keyed by tool |
| contracts:system.ts:34 | `z.enum([Claude,Codex])`, fixed fields | DTO | a: keep the fields, derive the enum |
| contracts:accounts.ts:98 ⚠k | `signsInWithLogin` | login kinds | a: `Record<SupportedAccountKind, boolean>` |
| contracts:accounts.ts:102 ⚠k | `METERED` list | metered kinds | a: `Record<SupportedAccountKind, boolean>` |

**Tool-name sets that imply a harness.** The search above misses these. Task 2 checks each one and records the
harness it assumes:
- `watcher/allowed-writes.ts:17`
- `chat/first-change.ts:10`
- `delivery/folder-edits.ts:25`
- `permissions/rules.ts:49`
- `copy-setup/session-calls.ts:25`, `:65`
- `pictures/before-rule.ts:35`

## Found in review, not in the table above

Each is fixed by the task named:
- `night-report/run-figures.ts:68,70`: string literals. Task 3.
- `takeover/prepare.ts:107`: task 7a, reading the session's harness.
- `runner/runner.ts:6156`: task 2.
- `accounts/agent-trial.ts:29`: compares a harness with an `AgentTool`. Task 1 rewrites it as
  `HARNESS_TRAITS[h].tool === tool`.
- `daemon/start.ts:2915` (was 2625): takeover servers call `requireHarness(row)` on the project's current
  account. Task 7a changes it to `source.harness`.

## Unclear for a third harness

Each of these keeps today's behaviour exactly. Its trait or switch comment says what a new harness has to
decide:
1. Web search: at the provider and unjudged, or as tool calls the judge sees (`hooks.ts:825/837/947`).
2. What Full access means (`hooks.ts:543/557`, `start.ts:2507`).
3. Which rules its refusal text already covers (`prompts.ts:864`).
4. Whether a Plan session uses the builder-setup relay or the broker (`shape-session-tools.ts:520`; relay is also `input.relay` for a Claude session on another folder).
5. Whether its tool calls reveal writes (`task-screens.ts:437`, `pictures/before-rule.ts:56`).
6. How it signs in to MCP servers (`linear-sign-ins`, `figma-sign-ins`).
7. The env each kind gets, if the third harness shares an existing kind (`launch.ts:360–441`).

**Generic `harnessOf` uses** (no binary branch). Task 7a sorts each into project work, an account errand or an
existing session (index, "Where each harness read comes from"). Review added these sites:
- `accounts/outage-breaker.ts:156`
- `accounts/agent-trial.ts:29`
- `conversation/explore-engine.ts:182`
- `radar/search-status.ts:19`
- `runner/runner.ts:4343`
- `start.ts:2704/2818/2839`
- `mcp/capability-covers.ts:32`
- `runner/read-back.ts:65`
- test helpers `test/chat-world.ts:408` and `trust/floor-notice.test.ts:97`

The original list:
- `team/routing-inputs.ts:24`
- `accounts/list-refresh.ts:66/132`
- `moves.ts:91`
- `preparer.ts:97`
- `service.ts:225/271/371`
- `environment/account-agent.ts:14`
- `catalogue/profiles.ts:60`
- `model-rows.ts:117/133/146/189`
- `daemon/account-judges.ts:26`
- `start.ts:1525/2414`
- `services.ts:1489`
- `area-namer.ts:36`
- `linear/reporter.ts:459`
- `radar/recommendations.ts:31`
- `db:store/accounts.ts:88`
- desktop `project-setup.tsx:172`, `account-drawer.tsx:63`, `accounts-section.tsx:144/154`, `used-by.ts:59`
