# A sandbox hides the builder's other programs

- **Date:** 2026-12-23

## Decision

1. **Every command 10db runs under `srt` is refused other programs' arguments and environment.** The patch 10db
   carries on `srt` adds `(deny process-info*)`, with process ids still listed and the sandbox's own processes still
   open. A gate, a repo MCP server and an approved commit all get it. Claude Code's own sandbox already has the rule.
2. **10db promises this only where it sets the rule or has tested it.** A Codex lane's sandbox is Codex's own, and
   10db can't add a rule to it, so `docs/security.md` makes no promise there.
3. **Whole agents are not wrapped in `srt`.** It stays the engine for what 10db starts itself, and the way to run a
   future agent that has no sandbox of its own, with that agent's key masked.

## Why

- **What leaked.** macOS gives any program the starting arguments and environment of the same user's other programs
  (`sysctl`, `KERN_PROCARGS2`). They hold account keys, the builder's MCP servers' secrets and session tokens.
  `(deny default)` does not cover `process-info`, and `srt`'s rule for its own processes reads as if it did. Denying
  the one sysctl, or `(target others)`, does not close it either (measured).
- **A test that could not fail hid it.** The probes used `/bin/ps`, which is setuid and never runs in a sandbox, so
  they passed whatever the rules said. They now use a small reader (`apps/daemon/test/procread.c`) that also proves it
  can read where it ran.
- **Why patch now.** `srt` pull request 919 carries the same rule and is not merged. The patch is redone by hand at
  every bump anyway, and the lines go when a release has them.
- **Why not wrap the agents.** macOS refuses a different sandbox inside a sandbox, so a wrapped agent's own sandbox is
  off and its shell can reach everything the agent needs, its login included. Turning the agents' sandboxes off and
  running their shells through `srt` leaves one missed path with no sandbox at all.
- **Open file names are a smaller matter.** `lsof` names another program's open file only where the profile lets the
  command read that file, with or without the rule.
