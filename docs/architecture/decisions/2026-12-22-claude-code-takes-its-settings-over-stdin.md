# Claude Code takes its settings over stdin, never on its command line

- **Date:** 2026-12-22
- **Amends:** `decisions/2026-11-30-builder-harness-settings-reach-claude-lanes-and-10db-keeps-its-own-keys.md`
  (that the settings travel as `--settings` on the command line, and that the editor warns of it)

## Decision

- Every Claude session that carries inline settings (a lane, Plan and a Full access chat) sets the SDK's
  `settingsDelivery: 'initialize'` (`SETTINGS_OFF_ARGV` in `apps/daemon/src/sessions/claude-query-options.ts`).
  The SDK then sends the settings, with the sandbox it merges into them, over stdin. Identity probes, connector
  probes and one-question completions carry no settings and are unchanged.
- The editor in Settings › Agents › Harness Settings no longer warns about the command line. It says that 10db
  stores the text unencrypted, which is still a reason to keep a token out of `env`.
- The check before a lane's first prompt (`claude-settings-loaded.ts`) stays as it is.
- The command a builder copies to take a session over in a terminal keeps `--settings`: it holds the effort and
  the name of a Keychain item, never a secret.

Provider parity: the same for a Claude plan, an API key and Bedrock, which run the same binary. A Codex lane
gets its settings over the app-server's own channel and has none on a command line.

## Why

The SDK's default puts the settings on `claude`'s command line, which any account on the Mac can read with `ps`,
and a builder's `env` block can hold a credential. 10db accepted that and warned of it because the SDK had no
other way. It has one now, on Claude Code 2.1.327 or newer; the oldest release 10db runs is 2.1.336
(`CLAUDE_CODE_VERIFIED_ON`). Leaving the option unset is deprecated.

Checked on 2.1.336 and 2.1.355, with a lane's own options and no prompt sent:

- the builder's `env` value and the sandbox's paths are absent from the process list, where `'argv'` shows them;
- `get_settings` reports the sandbox on and every ask rule present;
- a value that fails Claude Code's schema still ends the session with "Sandbox required but unavailable" and
  runs nothing.

The cost: the first prompt waits until Claude Code confirms the settings, and the session ends if it does not.
A sandboxed lane with harness settings already waited for that answer.

Turned down: a settings file named on the command line. It is one more file to protect from the lane and to
remove, and stdin leaves nothing behind.
