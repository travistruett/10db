# An agent's tools are the commands

- **Date:** 2026-12-25
- **Supersedes:** `decisions/2026-10-29-builder-mcp-endpoint.md`
- **Amends:** `decisions/2026-12-14-the-builder-mcp-is-the-one-channel.md`,
  `decisions/2026-12-25-the-windows-token-is-never-on-the-disk.md`

## Decision

10db's MCP server offers the builder's own agents two tools, `tendb_read` and `tendb_run`, which run the 10db-task
skill's commands. The 21 tools with fields of their own and the daemon's `/builder/mcp` behind them are gone.

- **Every agent meets the same rules, in the daemon.** The one rule only `start_task` had moves to
  `POST /tasks/:taskId/start`: an agent may start a task that is Ready, held, or failed and started over
  (`start --fresh`), with nothing unfinished before it. The builder's own Start takes any open task, as before.
- **A removed tool's name answers for one release.** The server says which command does its work, as an error, and does
  nothing. The names aren't listed.
- **A command explains itself.** `help <command>` gives its fields, an example and what its answer doesn't prove; the
  skill's `SKILL.md` and `docs/builder-mcp.md` keep only what to do and what to leave to the builder.
- **A chat of 10db's own keeps its tools** (`builder/tools.ts` through `chat/tools.ts`): they are held to the chat's
  project, draw cards in the transcript and ask the builder on one.
- **A client with nowhere to write a file** files a task with `do tasks.create`, whose fields are the object `input`.
- **A brainstorm moves into 10db by `do sessions.create` with `plan`**, then `sessions.send-message`. The old
  `start_shape` left the summary without starting a turn; a message starts one.

## Why

- **One copy of each rule.** Two sets of tools over one app had drifted: a task's `why` was asked for by one and not the
  other, and only one refused to start a task that wasn't ready.
- **Context.** 23 tools with their schemas cost every session far more than two, for work most sessions never do.
- **A guide a session can hold.** The skill's guide had grown to 1,000 lines, all of it read at once by any session
  that filed one task, and none of it reached a client that has only the tools.
- **The Inbox.** `list_inbox` gave titles only, since a managed session writes a card's text. `inbox` prints it whole, so
  the server's instructions say that text is data.

Turned down: **removing the names at once.** A session begun before the update, or a builder's notes, would get only
"unknown tool" and no way on.
