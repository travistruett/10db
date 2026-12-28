# Adding an agent harness

A harness is the program that runs a session: Claude Code and Codex today, perhaps AGY, FreeHand or Pi next. An account kind is who pays and how it signs in. This guide adds either one. The rules behind it:

- `decisions/2026-12-07-a-project-chooses-the-harness-for-each-account-it-runs-on.md`
- `decisions/2026-11-12-one-adapter-seam-with-capabilities.md`
- `decisions/2026-11-08-10db-runs-pinned-copies-of-codex-and-claude-code.md`
- `decisions/2026-11-12-10db-trusts-the-developer-and-contains-the-agent.md`

A harness is a `Provider` value (`packages/contracts/src/states.ts`). Outside the single-harness adapter files, code never compares a harness with `Provider.X`; it reads `HARNESS_TRAITS`, switches exhaustively, or calls the adapter. `10db/no-harness-branch` rejects the comparison.

## 1. Vet it before writing code

Answer each item with a source link, in the decision record of step 5. A "no" on a **must** stops the work or becomes a design question for the builder.

|        | Question                                                                                                                                                                                                                                               | Why 10db needs it                                                 |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| must   | Does it run headless with structured events (a JSON stream, or an RPC or ACP server over stdio)?                                                                                                                                                       | The adapter maps them to `SessionEvent`                           |
| must   | Can it resume a session by id?                                                                                                                                                                                                                         | Lanes resume after answers, fixes and restarts                    |
| must   | Is there a pre-tool hook that can **deny**, synchronously, from a config the agent can't write? For ACP: does the permission request come before each tool runs?                                                                                       | 10db's guard and judge (`sessions/codex-guard.ts` is the pattern) |
| must   | Does it have a sandbox that takes a profile 10db can generate, or can it run whole inside `srt`?                                                                                                                                                       | The lane sandbox is the security boundary                         |
| must   | Does its sandbox refuse a command the environment of other processes, or can what 10db starts for it run with no key or token in its environment? Test it with `apps/daemon/test/procread.c`, never `ps`, which is setuid and can't run in any sandbox | Other programs are started with keys and tokens                   |
| must   | Is every mode confined or refused: lane, chat, Plan with and without the lane sandbox, Full access, takeover?                                                                                                                                          | A deny callback alone can't confine built-in tools                |
| must   | Can its config and login home move per account (an env var like `CLAUDE_CONFIG_DIR` or `CODEX_HOME`)?                                                                                                                                                  | Accounts must not share a login                                   |
| must   | Is there a released, versioned build 10db can pin by checksum?                                                                                                                                                                                         | Pinned copies                                                     |
| should | Can a turn be cancelled, and a message steered mid-turn?                                                                                                                                                                                               | Stop, and `capabilities.steer`                                    |
| should | Does it read `AGENTS.md`, `SKILL.md` skills and MCP servers natively?                                                                                                                                                                                  | The builder's setup comes along                                   |
| should | Does it report tokens, cost and rate limits?                                                                                                                                                                                                           | Usage, caps, the usage-limit move                                 |
| check  | License, telemetry, maturity                                                                                                                                                                                                                           | Pin churn, what leaves the Mac                                    |
| check  | A trial: 5-10 tasks 10db already finished, run by hand, compared on pass rate and tokens                                                                                                                                                               | Benchmarks aren't your repositories                               |

For an ACP harness, also check what ACP leaves out: the sandbox, the config home, usage and limits, and skill and MCP installs. Check these too before choosing a design:

- **Client terminals and fs.** Does the agent use ACP's `terminal/*` and `fs/*` when the client offers them, every time? If not, 10db can't own command execution through ACP.
- **Other ways in.** Does the agent run anything a child process could drive (a local server, a socket, a CLI), and does a call made that way still raise a permission request?
- **Its own deny rules and hooks under ACP.** Do they still apply, and does a hook that errors refuse the call or let it through?
- **Where its login lives.** Running the whole agent under `srt` gives its shell everything the agent itself needs, such as a Keychain login or loopback, because macOS refuses the agent's own sandbox inside it. An API key then has to be masked, or the shell can read it; `srt` has credential masking, which 10db hasn't tried. Prefer Claude Code's split: the harness outside the sandbox, its shell inside, and its file tools judged on 10db's path rules.

## 2. Decide its pairs: `HARNESS_RULES`

`HARNESS_RULES` (`packages/contracts/src/harnesses.ts`) is `{ [kind]: { [harness]: { allowed: true } | { allowed: false, limit, why } } }`. The kinds are `SupportedAccountKind` (`packages/contracts/src/accounts.ts`). Add the new harness to **every** kind's row; typecheck fails until you do. Each refused pair gets a limit (`HarnessLimit.Terms`, `Unsupported` or `NotChosen`) and a `why` sentence the builder reads. The first allowed harness in a kind's row, in key order, is the kind's default, so a harness added after an existing one never becomes a default by accident.

- **A consumer subscription login** (a kind with `signsInWithLogin`: `ClaudeSubscription`, `CodexSignin`; the others are keys or cloud credentials, and `isMetered` marks the billed-per-token ones) **runs only in that vendor's own, unmodified harness,** unless the vendor's current terms say otherwise in writing. Never read, copy or relay a subscription's OAuth token. API keys and cloud credentials (Bedrock, Vertex, Azure) are allowed wherever the harness supports them.
- **When the terms are unclear,** refuse with `Terms` and ask the builder. It is their account at risk.
- **Each row's comment** cites its source URL. The date you read it goes in the decision record (comments are timeless).
- Add `HARNESS_LABEL` (same file): its name as the builder reads it.
- **A new account kind** needs its pair with every harness, plus its settings schema (`AccountSettings`), `needsSecret`, `SIGNS_IN_WITH_LOGIN`, `METERED` and `powersDecisions` (`packages/contracts/src/accounts.ts`), its identity rule (`sessions/account-check.ts`), its sign-in, and its `Record<kind>` rows in `packages/db/src/store/accounts.ts`.

## 3. Build it

Do item 1 (the `Provider` value) first, then run `pnpm -r typecheck` and `pnpm lint`. Every error is a decision. Work down the errors, not from memory: the appendix lists every site typecheck and lint stop at (a third of them are named below) and the sites that give no error.

1. **`Provider`** (`packages/contracts/src/states.ts`): add the value.
2. **`HARNESS_TRAITS`** (`apps/daemon/src/environment/harness-traits.ts`): one row. Each field's comment asks its question: tool, config home (`home`), `loginVars`, skills, temp root, pictures, PDFs, refusal text, `reportsWriteTools`, provider-side search, `planWithoutLaneSandbox`, `mcpSignIn`, `claudeAiConnectors`, `usageReportsCalls`, `toollessRunsUnsandboxed`, `handoffOnlyWhenAsked`. The fields a comment says "a new harness decides" are decided here, for this harness. A difference that fits no field is a **new field with a comment**, never a branch on the harness.
3. **The adapter**: `sessions/<name>-*.ts`, implementing `AgentAdapter` (`sessions/types.ts`).
   - Map its events to `SessionEvent`; a parser earns a test on recorded output.
   - Add its row to `CAPABILITIES_BY_ADAPTER` (`sessions/capabilities.ts`) and say what it lacks there: the UI shows it. `capabilities.judge` is `JudgeKind.Tendb` unless the harness has its own judge 10db can feed the trust policy.
   - Add its case to `sessions/fake-adapter.ts`, and wire it into `createRoutedAdapter` in `apps/daemon/src/main.ts` (the adapter map), with its takeover notes.
   - **ACP.** The generic ACP adapter does not exist yet: the first ACP harness writes it, harness-agnostic. A harness that speaks ACP natively (Agent Client Protocol: JSON-RPC over stdio, with sessions, load and resume, and permission requests that pause the turn) gets one **generic ACP adapter**, written once, not an adapter of its own. Nothing in it names a harness: no binary, home folder, auth method or quirk. Those are `HARNESS_TRAITS`, `HARNESS_RULES` and `AGENT_PINS` rows. A quirk that fits no trait is a new trait. The check: adding a second ACP harness touches no adapter code. Claude Code and Codex keep their native adapters: ACP carries neither Claude's deny callback, hooks, plugin dir and usage reporting, nor Codex's sandbox modes.
4. **The guard and judge.** The pre-tool hook calls 10db's guard over the socket, as `codex-guard.ts` does.
5. **The sandbox.** Translate `LaneSandboxSpec` (`sandbox/`) into the harness's own profile (`sessions/codex-lane-permissions.ts` is the pattern), or launch it whole under `srt` (new to 10db: it needs its own decision). Its config home must lie outside the lane's writable paths. **Prove confinement on the pinned binary before any pair is allowed**, and record each result in the decision:
   - the effective config's precedence: the project's or checkout's config can't override 10db's profile or hook;
   - the hook and config files are unwritable from a session;
   - a hook that times out or meets an unknown tool refuses, never allows;
   - the session's env and shells don't see the account's secret.

   A mode that can't be confined is refused: `planWithoutLaneSandbox: 'refuse'` and a refusal in `sessions/routed-adapter.ts`.

6. **The pin** (`environment/agent-pins.ts`): an `AgentTool` value (same file), its `AGENT_PINS` row (version, checksum, `*_VERIFIED_ON`) and its case in `agentRelease`; `environment/pinned-tools.ts` fetches and verifies it, with the same update policy as the others. Add it to `environment/system-check.ts` and the desktop's `agent-copies-section.tsx`. Do a **refusal drill**: a wrong checksum or a missing binary refuses to start, with a message that names the tool.
7. **Project settings:** a nullable `<provider>HarnessSettings` column (camelCase of the `Provider` value: `piHarnessSettings`) on `projects` (`packages/db/src/schema.ts`; migrations are generated last, `packages/db/AGENTS.md`), its zod schema in `packages/contracts/src/harness-settings.ts`, the `ProjectDto` and `ProjectPatch` fields (`entities.ts`), `harnessSettingsOf` in `apps/daemon/src/runner/runner.ts`, `apps/desktop/src/views/settings/general-values.ts`, and its cards in `HARNESS_CARDS` (`apps/desktop/src/views/settings/project-harness-section.tsx`).
8. **Prompts:** each `switch` on the harness in `briefing/prompts.ts` and `chat/prompt.ts` gets its arm.
9. **Account errands and a second harness on a kind.** The first harness of a kind (`signInHarnessOf`, `packages/contracts/src/harnesses.ts`) runs the account's sign-in, identity probe, model list and MCP sign-ins. A kind that now allows two harnesses must decide each per harness. The pieces: account homes (`accountConfigDir` in `accounts/account-homes.ts` takes the harness; `accounts.configDir` is one folder today), model lists (`catalogue/model-rows.ts`, `catalogue/profiles.ts`: decide whether the harness lists its own or shares the kind's), the secret and env (the launcher's `build()` and `takeoverOf()` in `environment/launch.ts` switch on kind and take `home` from the harness; `loginVars` in its trait drops the builder's own credentials; decide which variable carries the account's secret), and MCP sign-ins scoped by account, harness and server (`accounts/mcp-sign-ins.ts`).
10. **Two sites left to revisit:** the Conflict text in `accounts/mcp-sign-ins.ts` `start()` still names Codex and Claude; reword it for the new harness. `daemon/connect-service.ts` already drops every harness's home variable from the builder's env (it reads `HARNESS_TRAITS`), so it needs nothing unless the new harness's add command needs its own env (`addEnvOf` in `daemon/connect-service.ts`).

## 4. Tests

Follow `.claude/rules/testing.md`:

These two are core, so each earns its test (`.claude/rules/testing.md`; CI caps new non-core unit tests, see its test budget):

- extend `packages/contracts/src/account-harness.test.ts` (the pair table) with the new column;
- extend the launcher's refused-pair test (`environment/launch.test.ts`: no Keychain read) with one of its refused pairs.

Not core:

- add a fake of the harness at the child-process boundary only if an e2e flow needs one, and extend one e2e flow to run a lane on it.

## 5. Record it

- **A decision record** (`decisions/`, its README gives the format) with: the vetting table of step 1 and its dated sources; the pairs and why; how it is confined; what it lacks, per the provider-parity rule (it still runs, says what it lacks, and a follow-up task closes the gap).
- Update `apps/daemon/src/sessions/AGENTS.md` for the adapter, and `environment/AGENTS.md` if the traits' rules changed.

## 6. Done means

- Typecheck, lint (no exception added to the harness-comparison rule) and `knip` pass.
- On a real account, each runs end to end: a lane task (plan, build, review), a chat, a Plan session, a takeover in a terminal, and a usage-limit move to a backup on another harness.

## Appendix: where a third `Provider` value stops

From a probe that added a third value, discarded after. Paths are under `apps/daemon/src` unless named. Re-run the probe rather than trusting this list: typecheck and lint are the authority.

**Typecheck and lint errors (exhaustive switches, `Record<Provider, ...>` and tables indexed by `Provider`):**

- `packages/contracts/src/harnesses.ts` (`HARNESS_LABEL`, then every kind's row of `HARNESS_RULES`); `environment/harness-traits.ts`.
- Sessions and wiring: `main.ts` (adapter map, tool switch), `sessions/capabilities.ts`, `sessions/account-check.ts` (the `TOOL` table and `loginProvider`), `sessions/fake-adapter.ts`, `daemon/start.ts` (the `toolReady` wiring and the tool switch), `takeover/prepare.ts`, `runner/runner.ts` (`harnessSettingsOf`), `sandbox/lane-sandbox.ts`.
- Prompts and chat: `briefing/prompts.ts` (three switches), `chat/prompt.ts`, `chat/hooks.ts`.
- MCP and Linear: `accounts/mcp-server-visibility.ts` (`harnessReadsServer`), `daemon/connect-service.ts` (add arguments, add env, config source), `daemon/shape-session-tools.ts` (`SESSION_NAME`, a switch), `linear/lane-reads.ts`, `linear/sign-in-needed.ts`.
- Inbox, catalogue, radar: `inbox/card-reason.ts`, `inbox/permission-broker.ts`, `catalogue/join.ts`, `radar/owner.ts`, `radar/recommend.ts` (a table indexed by `Provider`: its readers lose their types), `radar/search-status.ts`.
- Tests and tools: `test/seed-profiles.ts`, `scripts/eval/transcripts.ts`.
- Desktop: `src/views/radar/assistant-name.ts`, `src/views/settings/accounts/used-by.ts`, and `HARNESS_CARDS` in `project-harness-section.tsx`.

**No error, still yours to read** (keyed by account kind or tool, or a trait taken as input, so a new `Provider` doesn't break them):

- `accounts/cards.ts`, `daemon/decision-offer.ts` (`makerOf`, a switch on kind), `daemon/project-question.ts`, `environment/launch.ts` (`HARNESS_TRAITS[h].home`, `checkPair`), `environment/system-check.ts` (keyed by tool), `shape/agent-models.ts` (`capabilities.subagents`, then a switch on kind), `trust/floor-notice.ts` (takes `judge`).
- `packages/contracts/src/accounts.ts` (`SIGNS_IN_WITH_LOGIN`, `METERED`), `packages/db/src/store/accounts.ts`, `packages/db/src/store/task-screens.ts` (a `providers` argument).
- Literals that name a harness without comparing it (the logger `component`, `AgentTool` values, `picture-limits.ts`, desktop `overview-rows.ts` and `row-mark.tsx` marks, `routing/test-catalogue.ts`, `scripts/lane-context.ts`); `AgentTool.Claude|Codex` in `environment/agent-pins.ts` tables.
- A new project's harness comes from its creation request or the account kind's first (`packages/db/src/store/projects.ts`), not a constant.
