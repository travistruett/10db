# 10db adds its own tools to Claude Code and Codex

- **Date:** 2026-12-25
- **Amends:** `decisions/2026-12-14-the-builder-mcp-is-the-one-channel.md`,
  `decisions/2026-11-24-a-chat-the-builder-turns-full-access-on-for-runs-as-claude-code-does.md`,
  `decisions/2026-11-08-10db-runs-pinned-copies-of-codex-and-claude-code.md` (the builder's own installs are never run)

## Decision

While Settings' "Agents in any repo can use 10db" is on, the installed app keeps its MCP server, `10db-builder`, in the
builder's own Claude Code and Codex settings. Turning the switch off takes it out.

- It runs once the daemon serves and at each flip of the switch, in the background, one tool at a time, with the builder's
  login environment. The installed app on its own data folder is the only 10db that does it.
- It runs the `claude` and the `codex` the builder's terminal runs: the first on the login environment's `PATH`, a script or
  a link included. It never runs the copies sessions run. It runs outside any sandbox, so a command in 10db's data folder,
  a project's checkout, a worktree or a temp folder, itself or through a link, is passed over, and those folders are off
  the `PATH` it gets.
- It uses each tool's own `mcp add` and `mcp remove`, for the settings folder the builder's terminal uses (Claude Code's
  user scope), never an account's.
- An entry is 10db's when it is just as `mcp add` writes it, with a command that ends
  `10db.app/Contents/MacOS/tendb-node` and one argument that ends `daemon/builder-mcp.mjs`, a hand registration
  included. 10db rewrites it when its app has moved. Any other entry of that name is the builder's and is left as it is,
  on or off: a server of theirs, or 10db's with anything added, such as a variable, a time limit or `enabled = false`.
- A tool the builder tells Codex to always allow is no such change, though Codex keeps it in the entry
  (`tools.<name>.approval_mode = "approve"`): the entry is still 10db's. An entry rewritten for a moved app loses it, so
  Codex asks once more. Any other `approval_mode` is written by hand and is the builder's change.
- A tool with no command on that `PATH`, or no settings on this Mac (no `.claude.json`, no Codex folder), counts as not
  installed and is skipped. A command that fails is given up, and tried again at the next launch.
- A command that takes over 20 seconds is told to end and given five more, and a 10db that closes waits up to five
  seconds for one under way. None is ever killed.
- An app macOS runs from a translocated path (downloaded and never moved) adds nothing: the path is gone at its next
  launch.
- Settings shows what 10db did for each tool.
- No session 10db runs loads the entry, on Claude or Codex. A lane, a chat and Plan get the builder's servers from
  10db, which leaves this one out and names it in the session's note with what the builder expects left out; so does a
  Full access chat on Codex. A Full access chat on Claude reads the builder's settings itself, so 10db starts it with
  the name on Claude Code's own list of denied servers, which adds to the builder's.

## Why

- **Setup nobody does.** The server was one command away, so almost no session had it.
- **The tool's own command.** Each settings format is its tool's to change, and both hold much that isn't 10db's.
- **The version that owns the file.** Claude Code brings the whole settings file to its own version when it changes one
  entry, so a second version would rewrite what the builder's own wrote. Measured with 2.1.345 and 2.1.353, each on a
  file the other wrote (the first four rows' values put in by hand, since both write the same migration number), one
  `mcp add` and one `mcp remove`:

  | In the file                                            | After another version changed one entry                                                     |
  | ------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
  | A newer version's migration number                     | Set back to its own, so the newer one would migrate again                                   |
  | An older version's migration number, or none           | Migrated: a permission choice moved to a `settings.json` it made, the number set to its own |
  | A key set to its default                               | Gone                                                                                        |
  | A project's prompt history from an old release         | Gone                                                                                        |
  | Servers, projects, keys it doesn't know, the file mode | As they were                                                                                |

  The builder's own `claude` migrates an old file and drops the same leftovers, but its next session does that anyway:
  on a file 2.1.353 wrote itself, the first add and remove left one empty `mcpServers`, and the second left every byte
  as it was. Codex 0.174.0 changes only the entry.

- **Read before writing.** `codex mcp add` replaces an entry of the same name without a word, and `codex mcp get`
  leaves out part of one, the tools always allowed among it. So 10db reads both settings files itself, and writes
  neither.
- **A cut write loses nothing.** Each tool writes a temporary file and renames it over its settings, and where the
  settings are a link, over what it links to, so the link stays (Claude Code 2.1.345, 2.1.346 and 2.1.353, Codex 0.174.0).
- **One set of tools in a session.** A chat already has 10db's own, held to its project and drawn as cards, so the
  server would give it a second set over the same app.
- **No settings for a tool the builder doesn't use.** A command that has never run has no settings, and the first ones
  are its own to make. The cost: a tool installed later gets the server at the launch after its first use.
