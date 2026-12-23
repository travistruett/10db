# The builder's harness settings reach Claude lanes, and 10db keeps its own keys

- **Date:** 2026-11-30
- **Amended by:** `decisions/2026-12-22-claude-code-takes-its-settings-over-stdin.md`, on how the settings
  reach Claude Code and what the editor warns of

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

A sandboxed lane with harness settings gets its prompt only after Claude Code itself reports the sandbox on and
every ask rule present (`claude-settings-loaded.ts`: the `get_settings` control request, asked in the preflight).
An answer that is missing, late, unreadable or without them ends the session as `sandbox_refused` before any
prompt, with a reason naming Settings › Agents › Harness Settings and what Claude Code said was wrong. A lane with
no harness settings is not asked: 10db wrote every value of its settings itself.

The editor names each key whose value 10db keeps, and warns that the settings reach Claude Code's command line.
Each session row records the compact JSON it started with (`sessions.harness_settings`, null for none). The
offsite backup copy removes `env` from both columns.

Settings › Agents › Harness Settings also lists what a lane runs with (`effective-harness-settings.ts` in
contracts, drawn by `effective-settings-card.tsx`): each of 10db's defaults (`TENDB_CLAUDE_LANE_DEFAULTS`, the
object `laneOptions` spreads, plus `disableBundledSkills`, which 10db leaves at Claude Code's own off) marked as
10db's or the builder's, with a control that writes the override into the JSON text above and a Reset that removes
it; the keys 10db keeps, each with its reason and no control; and, for Codex, the builder's feature switches and
the config keys 10db passes (`TENDB_CODEX_LANE_OVERRIDES`). It reads the same text the editor holds, so it follows
the builder's typing before they save. Codex's list is a description kept beside `codexThreadConfig`, not read
from a lane.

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

The builder's keys and 10db's travel in one object: the SDK merges its `sandbox` option into `settings` and
passes a single `--settings` JSON. Claude Code checks that object against its schema as a whole, and its loader
drops the object when one value fails (the SDK's bundled copy returns `settings: null`), so a wrong-typed value of
the builder's would take 10db's sandbox, ask rules and auto mode rules with it. The editor checks only that the
text is a JSON object with a text-valued `env`, so the lane asks Claude Code what it loaded rather than trusting
that the object was taken. The check fails closed: if a Claude Code does not answer `get_settings`, a lane with
harness settings does not start, and says so.

Turned down: refusing unknown keys (Claude Code's own schema accepts them, and a newer Claude Code may know a key
the pinned SDK doesn't); writing the settings to a file in the lane's checkout (a lane could rewrite it); a
separate env field (the settings' own `env` block is what Claude Code reads).

## Code Mode is not usable in a lane yet

The settings reach the lane, but a lane cannot use Code Mode's `REPL` tool. The guard reviews tools by name
(`CLAUDE_TOOLS_REVIEWED`, `apps/daemon/src/guard/reviewed-tools.ts`) and `REPL` is not among them, so an
unattended lane skips each call and an attended one cards each. Reviewing it means showing that calls a script
makes inside the REPL still reach the `PreToolUse` hook, on a Claude Code that has Code Mode; the SDK bundle for
2.1.316 names neither the switch nor the tool, and 10db's reviewed tool list is at 2.1.302. The editor says this when the env block sets
`CLAUDE_CODE_EXPERIMENTAL_CODE_MODE`. A follow-up task moves the pin and reviews the tool.

## Not verified live

- That the Claude Code at the reviewed tool list's version (2.1.302) answers `get_settings` with `effective.sandbox` and
  `effective.permissions.ask` as the check reads them: the lane that wrote the check could not run the pinned
  binary. If it does not, a lane with harness settings refuses to start instead of running unsandboxed.
- Whether the pinned Claude Code exits or skips on a `--settings` object that fails its schema. Both end the lane
  before a prompt: an exit through `SANDBOX_SETTINGS_ERROR`, a skip through the check above.
- That Claude Code applies the `--settings` env block in a live session.
