# apps/daemon/src/environment

- Each saved Linear read key has its own `linear-read:<uuid>` account under this install's Keychain
  service. The Linear read service owns retirement, including retries on startup.

- An `openrouter` account (kind `openrouter`) runs the Codex harness in its own `CODEX_HOME` (`codex-home.ts` writes its config with `model_provider = "openrouter"` and no `forced_login_method`; `launch.ts` reads its key from the Keychain into `OPENROUTER_API_KEY`; no Codex process 10db starts gets that variable, the key goes as a header in the thread config (`sessions/codex-key-delivery.ts`), and only a takeover's terminal reads it from the env, kept from its commands by `shell_environment_policy.exclude`). It is identified by its key's fingerprint (`credentialsMatch`: no account and `requiresOpenaiAuth: false`), and `launch.ts` refuses a row with no `configDir` before reading the Keychain, so Codex never falls back to `~/.codex`; at start a stored row with none is given one and the default lane cap (`giveOpenRouterHomes`). `environment/account-secret.ts` is the one check (recorded, present, unchanged) of an account's Keychain secret, read sync by launches and async by the judge.
- `environment/` owns the login env (memory only), the Keychain, the launcher and the system check. A login shell that can't be read at the start is read again in the background (`login-env-reader.ts`), so ask for the env each time (`launcher.projectEnv()`) and never keep a copy; the builder is told only once it keeps failing. `GET /system` answers from the services' last probe (tool versions and `gh api user`'s login, `ToolCheck.signedIn`); `?recheck=1` probes again, and nothing else does. Nothing else reads the login env, and only `launch.ts` names account variables (`CLAUDE_CONFIG_DIR`, `ANTHROPIC_API_KEY`, …); other modules use `SECRET_VARIABLES`, `signInCommand`, `Launcher.loginConfigDir()` and `Launcher.loginCodexHome()` (the login shell's absolute `CODEX_HOME`, a protected read through `ProjectAccessDeps.loginCodexHome` like `~/.codex`). Never write the login env or a secret to disk, the database or logs.
- `launch.ts` is the only place that sets or reads `CLAUDE_SECURESTORAGE_CONFIG_DIR` and `CLAUDE_CONFIG_DIR` values: an
  API-key or Bedrock session sets the first to the builder's own entry (`sharedEntryDir`), `session-env.ts` only lists
  both to strip them from the login env, and `connectorProbeEnv` and `staleNeedsAuthCache` are the one rule for the
  connector probe's env and the cache a keyed session clears. (`docs/architecture/decisions/2026-11-14-mcp-sign-ins-stay-in-each-agents-own-store.md`).
- `Launcher.takeover` is the environment of the builder's own terminal on an account: what to set, which names and
  prefixes to unset from the builder's shell (`BILLING_SWITCH_VARS`, `NESTED_SESSION_VARS`, the kind's dropped login
  variables, minus what the account sets), and where a key is read. It checks a keyed account's secret and holds no
  value: an API key is read by the agent's `apiKeyHelper` from `apiKeyHelperAccount`, a Bedrock key
  by the script (`keychain`) with `scrub` set so the agent keeps it from the commands it runs.
- Keychain service: `keychain-service.ts` alone names `KeychainService.Release` (`10db`, the builder's real secrets)
  and picks it only for a bundled daemon (build-info.json) on the default data dir; every other daemon, test and
  script uses `KeychainService.Dev` (`10db-dev`). No env var selects `10db`. A `Keychain` carries its `service`,
  and anything that reads an item itself (the takeover script, Claude Code's `apiKeyHelper`) takes it from there.
  A live test that writes real items uses `devKeychain`. `tests/repo/src/benchmarks-off.test.ts` checks both rules
  (`docs/architecture/decisions/2026-12-02-dev-runs-keep-their-own-keychain-service.md`).
- Keychain labels: `Keychain.write` takes a label from `keychain-labels.ts` (a fixed `KeychainLabel`,
  `accountItemLabel`, `slackBotLabel`) and puts it and `KEYCHAIN_COMMENT` on the `security -i` line; a label
  with `"`, `\` or a control character is refused, so names go in parentheses and pass through `labelText`.
  Lookups stay on service and account. `Keychain.items()` lists a service's items and labels with
  `security dump-keychain` (no `-d`, so no secret), read by `parseKeychainDump`.
- At start `daemon/keychain-tidy.ts` runs only when `serviceHasOneOwner(keychain.service)` (the installed app):
  `planKeychainTidy` (`keychain-tidy-plan.ts`, pure) relabels items whose label differs, rewriting the secret
  read just before, and names leftovers (an `account:*` item of no account or an archived one, and a
  `slack-bot:<team>` item of a workspace not signed in, judged only with Slack on). Leftovers are labelled
  `leftoverLabel`, reported once in one Activity notice (app setting `keychain.leftoversReported`), and never
  deleted. Archiving an account removes its secret after the row is archived; a Keychain failure there only warns.
- The Slack bot token is kept per workspace under Keychain account `slackBotAccount(teamId)` (`slack-bot:<teamId>`), written and read back by `PUT /slack/token` after `auth.test`; the signed-in workspaces are the `slack.workspaces` app setting and a project's binding is `slack.<projectId>` (`stakeholders/slack-workspaces.ts`).
- Agent CLI copies: `agent-pins.ts` is the reviewed pin, the floor and the major gate; keep its `*_VERIFIED_ON` and
  `*_SHA512` lines in their shape, which Renovate's regex rewrites. `agent-updates.ts` holds the pure rules
  (`decideUpdate`, `effectiveRelease`), `tools/adopted.json` and the registry integrity read; `pinned-tools.ts`
  adopts a later release of the pin's major in its release poll, only after `connect()` (from `daemon/start.ts`,
  with the switch in `agent-update-setting.ts` and the account trial in `accounts/agent-trial.ts`), and only while
  the running copy is ready, under the tool's one-at-a-time lock. A failed check, or 3 crashed sessions before one
  is proved, sets the release aside and keeps or restores the fallback; `fetchAgain` clears it. A check that could
  not be made is not a failed check: a registry document that can't be fetched (anything but
  `RegistryDocumentError`), a download that did not arrive (`PinnedDownloadError`) and an `unreachable` trial
  verdict record nothing, and the next poll tries the release again. Pruning keeps the running copy, the fallback
  and the pin. `environment/` never imports `sessions/`: `sessions/pinned-adapter.ts` reports each session's end as
  a `CopyVerdict` (a finished turn or a completed session proves the copy; an error, or a refusal before the
  prompt, is a crash; the rest is neutral), and the crash count and `proven` live on `adopted` in `adopted.json`,
  so a restart keeps them. Every write of that file goes through `save`'s one-at-a-time chain
  (`decisions/2026-12-04-10db-updates-its-agent-clis-within-a-major-by-registry-checksum.md`).
- CI's verdicts: `agent-checks.ts` reads `verdicts.json`, which `.github/workflows/agent-cli-check.yml` publishes
  on the `agent-checks` prerelease after the live tests run on npm's newest release of each tool. Each release
  poll fetches it beside `latest` (`PinnedToolsOptions.fetchChecks`); a feed that can't be read or parsed keeps the
  last one, and with none nothing is held (fail open). When CI failed npm's newest release, `decisionOf` passes it
  to `decideUpdate` as `held`, which never adopts it, and `statuses()` shows it as `setAside` ("CI's live test of
  <release> failed: <tests>") while nothing is set aside here. It is never written to `adopted.json`: a later
  passing verdict lifts it at the next poll, and `fetchAgain` lifts it in memory until a restart. A test of
  `startPinnedTools` passes a `fetchChecks`, or it reaches GitHub
  (`decisions/2026-12-08-ci-tries-each-agent-cli-release-before-10db-adopts-it.md`).
- `harness-traits.ts` is the one table of how a harness behaves (`HARNESS_TRAITS`, keyed by `Provider`): the CLI tool, the
  config-dir variable and folders, the login variables a terminal drops, and the capability flags the lane, chat and
  sign-in code read. Data that differs between harnesses is a trait; code that differs is an exhaustive `switch` over
  `Provider` or a method on the adapter. The rule, which `10db/no-harness-branch` enforces: outside the
  single-harness adapter files (`sessions/claude-*.ts`, `sessions/codex-*.ts`, `sessions/full-access.ts`) a harness is
  never compared with `Provider.Claude` or `Provider.Codex`. A trait whose comment says what a new harness must decide
  keeps today's two behaviours until one does. The table imports no value from `launch.ts` or `sessions/`.
