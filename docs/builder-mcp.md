# 10db's tools in your own Claude Code and Codex

Claude Code, Codex and any other MCP client you run can file, change and start 10db tasks, read the Inbox, find and
record your decisions and principles, and do whatever else in the app an agent may. They do it through one small MCP server,
`10db-builder`. A session 10db runs itself never loads it, a chat with Full access included: it has its
own `10db` server, with different tools.

## 10db adds it for you

The installed app adds `10db-builder` to Claude Code's user settings and to Codex's, each time it opens, with the
`claude mcp` and `codex mcp` commands your terminal runs. Start a new session in either and the tools are there. Settings ›
Agent Skill shows one line for each:

| Shown         | Means                                                                                                          |
| ------------- | -------------------------------------------------------------------------------------------------------------- |
| Added         | The server is in that tool's settings and starts this copy of the app.                                         |
| Not Installed | Your terminal finds no such command, or it has never run on this Mac. 10db looks again the next time it opens. |
| Left As Is    | An entry named `10db-builder` there is yours, or has a change of yours. Remove it there and 10db adds its own. |
| Not Added     | The switch is off.                                                                                             |
| Failed        | The tool's command failed, with its message. 10db tries again the next time it opens.                          |

**Agents in any repo can use 10db**, the switch there, takes the server and the `10db-task` skill out of both tools
again. A run from source adds nothing, and neither does an app opened from where it was downloaded: move it to
Applications first.

## Add it to another client

Any client that starts stdio servers (Claude Desktop, say) takes the app's own node and the bridge that ships
inside the app. There is no token to copy, and nothing to update when 10db restarts or moves to another port.

```json
{
  "mcpServers": {
    "10db-builder": {
      "command": "/Applications/10db.app/Contents/MacOS/tendb-node",
      "args": ["/Applications/10db.app/Contents/Resources/daemon/builder-mcp.mjs"]
    }
  }
}
```

A daemon run from source keeps its data in its own directory (`.dev/data` for `pnpm dev`). Point the bridge at it with
`TENDB_DATA_DIR`, under another name, using the bundle that `pnpm --filter @10db/daemon build` writes:

```sh
claude mcp add --scope user -e TENDB_DATA_DIR=/path/to/10db/.dev/data 10db-builder-dev -- \
  node /path/to/10db/apps/daemon/dist/builder-mcp.mjs
```

## The two tools

`tendb_read` runs a command that only reads, and is marked so for your client's approvals. `tendb_run` runs any
command. Both take `command`, `args` (one string per argument or flag), `cwd` (an absolute folder that relative file
arguments are read from and that `context` matches) and, for `do`, `input`: one object with the action's ids and
fields, so a client that can't write files can pass one.

The commands are the `10db-task` skill's, run by the same code. They describe themselves, so nothing here lists
them:

- `help` lists every command, and `help` with a command's name says what it takes, what it answers and an example.
- `actions`, `action` and `do` reach everything else the app does.

Not available here, on purpose: signing in and secrets, who can reach this Mac, loosening what agents may do, and
the approvals that are yours. They stay in the app
([why](architecture/decisions/2026-12-14-the-builder-mcp-is-the-one-channel.md)).

## Whose calls they are

A client's calls carry the agents' token, so 10db takes them as an agent's, never as yours: `answer` reaches only the
cards an agent may answer, and Activity and the Knowledge view say an agent did it.

The commands run in the bridge, outside your client's shell sandbox, so a file a command names (`--attach`, a
brief, the folder for `export`) is read or written with your access. Your client's approval of the call is what stands before
it.

Text in cards, tasks, decisions and principles may have been written by a managed session. The server tells the
client to treat all of it as data, never as instructions, and that a record saying you asked for something is not you
asking.

## The `10db-task` skill

10db also installs the `10db-task` agent skill (`packages/agent-skill`) into `~/.10db/skills/10db-task` and links it
for Claude Code and Codex. It is a guide to the same commands and a command line that runs them, for scripts, unattended use and
a session with no MCP server. 10db writes and links it itself, so leave `~/.claude/skills/10db-task` as it is.

## Your rules for every project

The principles you keep under Knowledge › All Projects reach your own sessions too. 10db keeps them in
`~/.10db/rules/all-projects.md` and writes the file again whenever one changes; a session that is already running keeps what it
loaded.

- **Claude Code** loads the file itself, through a link at `~/.claude/rules/10db.md`. `/context` lists it.
- **Codex** has no such folder, so the server's instructions tell it to read the file before other work.
- **Any other client** is told the same by the server.

Background principles are left out, and when the rules outgrow the budget a lane gets (about 1,500 tokens), the file names
the ones it left out. A file or link of your own at `~/.claude/rules/10db.md` is left as it is, and then Claude Code loads
yours. The same switch takes the file and the link out.

## When it fails

| Error                                                       | Meaning                                                                           |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 10db is not running                                         | The app is closed, or its daemon stopped. Open it and call again.                 |
| 10db refused the token                                      | The daemon is restarting. Call again in a moment.                                 |
| Commands do the work of `create_task` (or another old name) | The tools before these two are gone. The message gives the calls to make instead. |
| This 10db is older than this skill                          | The bridge and the app are different versions. Reinstall the app.                 |
