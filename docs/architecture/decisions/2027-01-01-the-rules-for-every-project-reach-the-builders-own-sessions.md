# The rules for every project reach the builder's own sessions

- **Date:** 2027-01-01
- **Amends:** `decisions/2026-12-25-10db-adds-its-own-tools-to-claude-code-and-codex.md`

## Decision

While "Agents in any repo can use 10db" is on, the installed app keeps the principles that target `you` in one file,
`~/.10db/rules/all-projects.md`, for the sessions the builder starts outside 10db.

- **Claude Code** loads it through a link at `~/.claude/rules/10db.md`. A file or link of the builder's there is left as it
  is, and the switch takes out only 10db's.
- **Codex**, and any other client of `10db-builder`, is told by the first line of the server's instructions to read the file
  before other work, while there is one.
- The file holds what a lane's pack would, in its order and budget, with each rule's stage and kind of work in words and
  no keys or ids. Background is left out. It is written at each start and at every change to a principle.
- No session 10db runs loads it. A Full access chat on Claude reads the builder's settings, so 10db starts it with both
  paths on Claude Code's own list of excluded files, which adds to the builder's.
- **A chat asks before it records a principle for every project, or makes one of its project's hold everywhere.** The card
  quotes the very line the file would hold, tags included (`ruleLine`), since a tag is free text too. A project's own is
  still recorded without asking.

## Why

- **The same builder, the same rules.** A rule like "say the size first" was followed by lanes and unknown to the
  session in the terminal, unless it was copied by hand into another file, where the copies drifted.
- **A file, not a hook.** A `SessionStart` hook would be an entry in the builder's own settings, and Codex skips a hook until
  the builder trusts it. Claude Code loads `~/.claude/rules` with nothing to register, and the file works with 10db closed.
- **Not the builder's `CLAUDE.md` or `AGENTS.md`.** Those are theirs to write, often a link into a repository, and Codex
  loads one global file only.
- **Codex follows the line.** Codex shows a session the first line of a server's instructions, 250 characters of it, before
  a tool is used. With Codex 0.174.0, four of four small sessions (a fix, a label, a question, a plan) read the
  file before anything else. That is the model's choice each time, not a guarantee.
- **No ids.** With them 19 rules took 2,400 tokens of a Claude Code session, and without them 1,300. A session that changes
  a rule searches for it first anyway.
- **Why a chat asks.** A chat is in the sandbox and may have read a hostile page. Recorded alone, its rule would become an
  instruction to sessions outside the sandbox. The builder's own agents need no such card: they run with the
  builder's access and could write `~/.claude` themselves.
- **The cost.** Every new session outside 10db starts about 1,300 tokens heavier, and a poor rule now reaches all of them.
  Knowledge › All Projects is where to see and retire one.
- **One Claude folder.** The link goes in `~/.claude`, as the skill's does. A terminal that runs Claude Code on another
  `CLAUDE_CONFIG_DIR` loads no rules.
