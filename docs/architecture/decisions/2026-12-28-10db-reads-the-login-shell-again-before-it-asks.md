# 10db reads the login shell again by itself before it asks the builder

- **Date:** 2026-12-28
- **Amends:** `decisions/2026-11-08-the-inbox-holds-what-needs-the-builder.md` (when an unreadable login shell
  needs the builder)

## Decision

- A login shell that can't be read as the daemon starts is read again behind the running daemon, at growing
  intervals, until a read works. Sessions started after that get its environment, and nothing is shown.
- The Inbox card comes only once several reads have failed. It says what new sessions may lack and what to
  look at, and has Try Again. 10db goes on trying while the card is there.
- `CLAUDE_CONFIG_DIR` and `CODEX_HOME` keep the values the daemon started with, since the sandboxes close those
  folders at the start. A later read that names others asks for a restart instead of moving them.

## Why

The shell was read once, with ten seconds to answer. A daemon that started while the Mac was dropping in and
out of sleep missed that, ran every session without the builder's environment until its next start, and showed
a decision with no answer to give, about a shell that by then took a fifth of a second.

Turned down:

- **A longer first read.** It holds up every start behind a shell that may never answer.
- **Only a Try Again button.** It asks the builder for a click 10db can make itself.
