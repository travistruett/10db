# The builder's harness settings reach Claude lanes, and 10db keeps its own keys

- **Date:** 2026-11-30

## Decision

A project holds the builder's own Claude settings JSON (`projects.claude_harness_settings`, edited in Settings ›
Agents › Harness Settings). Every Claude lane of the project passes it to Claude Code through the SDK's `settings`
option (`--settings`), merged in `laneOptions` (`apps/daemon/src/sessions/claude-query-options.ts`) as 10db's
defaults, then the builder's settings, then the keys 10db keeps:

- Top-level `sandbox`, `permissions`, `autoMode` and `disableAllHooks` (`TENDB_CLAUDE_KEYS`): the builder's value
  is dropped and 10db's is used.
- Hooks on `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `ConfigChange` and `PermissionRequest`
  (`TENDB_CLAUDE_HOOK_EVENTS`): the builder's hooks for these events are dropped; their hooks on every other
  event stay.
- Every env name the session sets itself: the account's and login env, the sandbox env and the scrub switch,
  `LANE_ENV`, tool search and the updater switch, and `TENDB_CLAUDE_ENV_NAMES`. Claude Code applies a
  `--settings` env block over the process env, so a name left in would replace 10db's value.

Every other key is the builder's and wins over 10db's defaults (`autoMemoryEnabled`, `disableBundledSkills`,
`cleanupPeriodDays` and the rest). A key Claude Code's settings don't list is kept and flagged in the editor,
not refused: the SDK's `Settings` type ends in `[k: string]: unknown`. The text must parse to a JSON object whose
`env`, if present, maps names to strings, and is at most 16 KiB (`ClaudeHarnessSettingsText`).

The editor names each key whose value 10db keeps, and warns that the settings reach Claude Code's command line.
Each session row records the compact JSON it started with (`sessions.harness_settings`, null for none). The
offsite backup copy removes `env` from both columns.

Codex lanes take the project's feature switches instead
(`2026-11-30-a-projects-codex-feature-switches-reach-its-codex-lanes.md`). Plan, explore sessions and Full
access chats take none: they are not lanes.

## Why

Claude Code reads some switches only from settings: Code Mode (`CLAUDE_CODE_EXPERIMENTAL_CODE_MODE`) reaches an
Agent SDK session only from the env block of `--settings`, and the process env is ignored without a word. A lane
loads no settings file (`settingSources: []` when sandboxed), so inline settings are the builder's only route.

The builder chose that 10db's keys win. The sandbox and permission keys are how 10db contains the agent, and a
`PreToolUse` or `PermissionRequest` hook from settings could rewrite or approve a call after the guard judged
it, so those stay 10db's. Everything else is the builder's setup, which comes along by default (trust the
developer, contain the agent).

The SDK puts `--settings` on `claude`'s command line, where other programs on the Mac can read it with `ps`. 10db
does not refuse secrets there (the builder owns their setup); the editor says so plainly, and the backup copy
leaves the env block out.

Turned down: refusing unknown keys (Claude Code's own schema accepts them, and a newer Claude Code may know a key
the pinned SDK doesn't); writing the settings to a file in the lane's checkout (a lane could rewrite it); a
separate env field (the settings' own `env` block is what Claude Code reads).
