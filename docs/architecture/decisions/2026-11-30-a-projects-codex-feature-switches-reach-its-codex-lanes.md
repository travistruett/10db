# A project's Codex feature switches reach its Codex lanes

- **Date:** 2026-11-30

## Decision

Settings › Agents › Harness Settings lists the features the pinned Codex prints with `codex features list` (name,
stage, state), each as a switch. The daemon reads the list (`GET /settings/codex-features`,
`apps/daemon/src/sessions/codex-features.ts`) on a home of its own under `<data dir>/codex-features` that holds no
config, from that home's empty folder, so each state is Codex's own default and no account's or project's files
are read. A list once read is kept while the same copy of Codex runs.

A project stores only the features switched away from Codex's own state
(`projects.codex_harness_settings`, `CodexHarnessSettings`: `{ features: { name: boolean } }`). Every Codex lane
of the project carries them in its `thread/start` config as `features`, merged as the builder's switches, then
the features 10db keeps (`TENDB_CODEX_FEATURES`):

- the ones the account home sets (`LANE_FEATURES` in `codex-home.ts`: the network proxy on; goals, memories,
  apps, plugins, image generation, the browser, computer use and skill MCP installs off);
- `hooks` on, since the guard is a hook;
- `request_permissions_tool` and `exec_permission_approvals` off, since they let a model ask for more than its
  lane has.

The list marks each of these "Set by 10db" with 10db's value and a disabled switch. A lane with no switch
carries no `features` table, as before. A name the installed Codex doesn't list is left out of the thread's
config: the app-server runs with `--strict-config`, and a switch saved under an older Codex must not stop a lane.
The session reads the names with `codex features list` on its own env; if that read fails, every name is sent
and a warning is logged. The session row records the switches the project asked for (`sessions.harness_settings`,
`{"features":{…}}`).

Plan, explore sessions and Full access chats take none, as on Claude.

## Per provider

- A Claude plan, Bedrock or an API key: the project's Claude settings JSON reaches its lanes; the Codex switches
  are stored and wait for a Codex account.
- A ChatGPT/Codex plan or OpenRouter through Codex: the switches reach its lanes; the Claude JSON waits likewise.

## Why

The builder's setup comes along by default (trust the developer, contain the agent), and Codex ships work behind
feature flags that only its config turns on. The features 10db keeps are the ones its containment stands on;
every other is the builder's call. The start checks still refuse a thread whose permission profile or reviewer
is not 10db's, whatever a switch did.

## Not verified live

That Codex applies a thread-level `features` entry to a running thread was not checked against a signed-in
Codex in this change; a Full access chat already sets `features.network_proxy` the same way. Whether
`--strict-config` refuses an unknown feature name was not checked either, which is why unknown names are left out.

Turned down: a raw config override in this change (it needs a list of the config keys 10db keeps, and is filed as
a follow-up); passing `-c features.x=…` on the app-server's command line (the thread config travels over stdin
and is already how a session sets its config); listing features under the project's account home (the list
would differ by account, and a Claude-only project has none).
