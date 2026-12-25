# 10db adds its own tools to Claude Code and Codex

- **Date:** 2026-12-25
- **Amends:** `decisions/2026-12-14-the-builder-mcp-is-the-one-channel.md`,
  `decisions/2026-11-24-a-chat-the-builder-turns-full-access-on-for-runs-as-claude-code-does.md`

## Decision

While Settings' "Agents in any repo can use 10db" is on, the installed app keeps its MCP server, `10db-builder`, in the
builder's own Claude Code and Codex settings. Turning the switch off takes it out.

- It runs once the daemon serves and at each flip of the switch, in the background, one tool at a time, with the copies of
  the CLIs that sessions run and the builder's login environment. The installed app on its own data folder is the only
  10db that does it.
- It uses each tool's own `mcp add` and `mcp remove`, for the settings folder the builder's terminal uses (Claude Code's
  user scope), never an account's.
- An entry is 10db's when its command ends `10db.app/Contents/MacOS/tendb-node` and its one argument ends
  `daemon/builder-mcp.mjs`, a hand registration included. 10db rewrites it when its app has moved. Any other entry of
  that name is left as it is, on or off.
- A tool with no settings on this Mac (no `.claude.json`, no Codex folder) counts as not installed and is skipped. A
  command that fails or takes over 20 seconds is given up. Either is tried again at the next launch.
- Settings shows what 10db did for each tool.
- No session 10db runs loads the entry, on Claude or Codex. A lane, a chat and Plan get the builder's servers from
  10db, which leaves this one out and names it in the session's note with what the builder expects left out; so does a
  Full access chat on Codex. A Full access chat on Claude reads the builder's settings itself, so 10db starts it with
  the name on Claude Code's own list of denied servers, which adds to the builder's.

## Why

- **Setup nobody does.** The server was one command away, so almost no session had it.
- **The tool's own command.** Each settings format is its tool's to change, and both hold much that isn't 10db's.
- **Read before writing.** `codex mcp add` replaces an entry of the same name without a word.
- **One set of tools in a session.** A chat already has 10db's own, held to its project and drawn as cards, so the
  server would give it a second set over the same app.
- **No settings for a tool the builder doesn't use.** 10db runs its own copies of both CLIs, so it could write to
  either; making `~/.codex` for someone without Codex would leave a stray folder. The cost: a tool installed later gets
  the server at the launch after its first use.
