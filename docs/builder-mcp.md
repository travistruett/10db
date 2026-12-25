# The builder's MCP tools

Any MCP client you run can list, create, edit, start and park 10db tasks, read the Inbox, and find and record
your decisions and principles. These are **your** tools: a managed session never sees them (it has its own `10db` server, with different tools).

## Add it to a client

One command, once. It names the app's own node and the bridge that ships inside the app, so there is no token to
copy and nothing to update when 10db restarts or moves to another port. A client's calls carry the agents' token, so
10db takes them as an agent's, never as yours, and each tool reaches only what that token may.

Claude Code:

```sh
claude mcp add --scope user 10db-builder -- \
  /Applications/10db.app/Contents/MacOS/tendb-node \
  /Applications/10db.app/Contents/Resources/daemon/builder-mcp.mjs
```

Codex:

```sh
codex mcp add 10db-builder -- \
  /Applications/10db.app/Contents/MacOS/tendb-node \
  /Applications/10db.app/Contents/Resources/daemon/builder-mcp.mjs
```

Any other client that starts stdio servers (Claude Desktop, say) takes the same two paths in its config file:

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

Start a new session in the client; the tools are `list_projects`, `list_kinds`, `list_tasks`, `list_goals`,
`get_goal`, `create_task`, `edit_task`, `remove_task`, `start_task`, `move_task`, `run_next`, `list_inbox`, `start_shape`, `search_knowledge`,
`save_decision`, `save_principle`, `supersede_knowledge`, `retire_knowledge`, `withdraw_knowledge`,
`list_proposals`, `import_plan`, `tendb_read` and `tendb_run`.

The goal tools read the goal list's own digest, never the digest route, so reading a goal does not mark it as
viewed in the app.

The server starts and lists its tools whether or not 10db is open. A call made while 10db is closed answers
"10db is not running: open the 10db app and try again"; open the app and call again, with no restart of the
client.

### A development daemon

A daemon run from source keeps its data in its own directory (`.dev/data` for `pnpm dev`). Point the bridge at it
with `TENDB_DATA_DIR`, using the bundle from `pnpm --filter @10db/daemon build` (it writes
`apps/daemon/dist/builder-mcp.mjs`):

```sh
claude mcp add --scope user -e TENDB_DATA_DIR=/path/to/10db/.dev/data 10db-builder-dev -- \
  node /path/to/10db/apps/daemon/dist/builder-mcp.mjs
```

The bridge reads no other 10db variable.

## What the tools do

| Tool            | Does                                                                                                                                                             |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_projects` | Projects with their areas, hazards, isolate list, board columns (ids for `move_task`), default rigor and delivery.                                               |
| `list_kinds`    | The kinds a task can have, each with its key, its lowest rigor and what it changes (review, own copy, Inbox).                                                    |
| `list_tasks`    | A project's **open** tasks. Finished and removed tasks are left out.                                                                                             |
| `list_goals`    | A project's goals with their status and open and done task counts. Read-only.                                                                                    |
| `get_goal`      | One goal in full: objective, notes, criteria and its tasks with their dependencies. Read-only.                                                                   |
| `create_task`   | Makes a task from a title, why, description, criteria, areas, dependencies, rigor, kinds and landing; returns its id. A rigor below a kind's minimum is refused. |
| `edit_task`     | Changes a task's title, why, description, criteria, rigor, kinds, areas or landing (areas while no run holds a claim; landing only before it starts).            |
| `remove_task`   | Removes a task that has not started, or one whose every run was cancelled, in no pass and with no saved work.                                                    |
| `start_task`    | Starts a **Ready** task, resumes a held one, or with `fresh` starts a failed one over; any other is refused (see below).                                         |
| `move_task`     | Moves a task to a board column (parking it), or with `to: null` back to Planned.                                                                                 |
| `run_next`      | Puts a started task that is waiting for a lane first in line for the next free lane (see below).                                                                 |
| `list_inbox`    | Open Inbox cards: id, kind, project, title, time. Answer them in the app, or with the `answer` command.                                                          |
| `start_shape`   | Moves a brainstorm into Shape: a conversation whose first message is your summary, with inline text files (256 KB in all, never paths).                          |

The knowledge tools are in [Decisions and principles](#decisions-and-principles).

`create_task` refuses what the New Task form refuses, with the same words ("Add at least one acceptance
criterion", "Choose at least one area", and the API's messages for an unknown area or a title with a line break).
The drafting guidance asks for a title that is the plain-words what (a few words, one line) and a `why` (one
sentence, at most 200) on every task. The title is the task's one name, shown everywhere and the pull request's title;
10db adds the commit prefix. The API still takes `why` as optional and empty by default, and a title or why too long or
with a line break is refused in the API's words, which name the field.
`landing` (`{kind:'base'}`, `{kind:'branch', branch}` or `{kind:'hold'}`) says where the task's pull request goes;
omitted, a new task gets the project's default. A branch origin lacks is refused in the API's words on both tools, and
`edit_task` refuses a landing change once the task has started.

`run_next` is the Board's Run Next button, through the same daemon path as `POST /tasks/:taskId/run-next`: it takes
`taskId`, stamps the task's queued workstream so the scheduler gives it the next free lane, and answers
`{ taskId, workstreamId, state, waitingOn }`. `waitingOn` holds the titles of the task's dependencies that aren't done;
while any are open the task runs once they finish, still ahead of the other queued tasks. It refuses what the Board
refuses, in the same words: "Task <title> isn't waiting for a lane" for a task that hasn't started or whose latest
workstream is running or finished, and the API's "not found" for an unknown task. Start a Ready task with `start_task`
first; a task parked or held back is not queued.

`start_task` also resumes a **held** task (one set aside with `POST /tasks/:taskId/hold`, shown in Blocked), the same
way the Board's Start does: its run keeps its batch and worktree and goes back in the queue, and the tool answers
`{ taskId, workstreamId }` for that run. It still refuses a task that waits on unfinished dependencies (a Backlog task,
or a held one whose dependencies aren't done) and a task with a run in progress or one that is parked.

`start_task` takes an optional `fresh: true`, the `fresh` of `POST /tasks/:taskId/start`. A task whose latest run
failed is not Ready, so `start_task` refuses it unless `fresh` is set. With it, the task starts over from the base
branch in a new batch (the drawer's Start over): the failed attempt's batch is abandoned when it holds only that task's
work, and its branch is kept. The daemon runs its start checks (dependencies, landing, parked) before it abandons
anything, and a refusal leaves the old batch as it was. On a task that never ran, `fresh` changes nothing. The tool
cannot continue a failed run in its batch; that stays the failure card's Retry.

### The command tools

`tendb_read` and `tendb_run` run the [`10db-task` skill's](#the-10db-task-skill) commands, so what the tools above
don't cover (a project's settings and hazards, plan import, goals, Inbox answers, runs, batches) is done with them.
Each takes `command`, `args` (one string per argument or flag) and `cwd`, an absolute folder that relative file
arguments are read from and that `context` matches. `tendb_read` is marked read-only and refuses a command that can
change something. The command `help` lists them all.

They are the CLI's own code, run with the same agents' token as the tools above: the CLI's checks and refusals, and
an agent's authority, never yours. So `answer` reaches only the cards an agent may answer. They run in the bridge, outside your client's
shell sandbox, so a file a command names (`--attach`, a brief, the folder for `export`) is read or written with your
access: your client's approval of the call is what stands before it.

Not available here, on purpose: signing in and secrets, who can reach this Mac, loosening what agents may do, and
the approvals that are yours. They stay in the app. Which channel carries what is
[decided here](architecture/decisions/2026-12-14-the-builder-mcp-is-the-one-channel.md).

### Everything else the app does

Three commands reach the app's own actions, for what no command or tool above covers:

1. `actions` with a word or two finds an action; alone it lists the areas. One marked `(only you)` is yours, in the app.
2. `action` with a name says what it takes and whether it changes anything.
3. `do` with a name runs it. Both tools take `input` for it, one object with the action's ids and fields, so a client
   that can't write files (Claude Desktop) can pass one: `{"command": "do", "args": ["knowledge.set-places"], "input": {…}}`.

`tendb_read` runs `do` only for an action that reads, and names `tendb_run` otherwise, and for `--out`, which writes a file. An action that deletes for good or
can't be picked up again answers first with what would go and a code; the same call with `--confirm <code>` goes ahead.

## Decisions and principles

The same records as the [knowledge API](knowledge-api.md), through the same services, so a client with these tools
and a script with `curl` see one store. A session reaches for them on its own: the server's instructions say to
record a rule when you state it with _always_ or _never_, or decide something that should outlive the conversation,
and to search before recording.

| Tool                  | Does                                                                                                                                                                                                                        |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_knowledge`    | A project's decisions and principles (yours, builder-wide, included): `GET /projects/:id/knowledge` with `q`, `kind`, `scope`, `area`, `shelf` (`current`, `past`, `all`), `page` and `pageSize`; one page and the `total`. |
| `save_decision`       | Records a decision: `question`, `choice`, `rationale`, optional `scope` (`you`, `project`, `area`), `area`, `quote`.                                                                                                        |
| `save_principle`      | Records a rule, confirmed at once: `statement`, optional `kind` (`policy`, `heuristic`, `belief`), `topicKey`, `rationale`, `scope`, `area`, `quote`.                                                                       |
| `supersede_knowledge` | Changes a current decision or principle by `id` (`dec_…` or `pri_…`): name only the fields to change; the old record stays in history.                                                                                      |
| `retire_knowledge`    | Ends a current principle (`pri_…` only) with a `reason`; it stays in history.                                                                                                                                               |
| `withdraw_knowledge`  | Withdraws a current decision or principle recorded by mistake, with a `reason`; the record it replaced becomes current again.                                                                                               |
| `list_proposals`      | Principles that sessions or 10db proposed, waiting for you: `id`, title, rationale and the proposed rule. `status` is `pending` (default), `accepted` or `rejected`.                                                        |

The tools are named differently from a managed session's `find_knowledge` and `record_decision` on purpose: a
managed session never reaches this server, and these take effect at once. What a client writes is recorded as an agent's,
and the Knowledge view says so; what you write in the app is yours.

**The source.** The server is stateless and knows no client session, so every write tool takes an optional `quote`
(your own words as the client reports them, up to 2000 characters) and stores `{ "via": "builder_mcp", "quote": … }` as a builder source. The
record's provenance (`GET /decisions/:id/provenance`, `GET /principles/:id/provenance`) shows `origin.via` as
`builder_mcp` and the quote. A supersede shows it on the successor; a retire under `retired.source`, a withdrawal
under `withdrawn.source`. A write without a `quote` still records the MCP server as the source. The tools take no
other source fields and no dry run, and refuse them; use the API for those.

**Refusals are the API's.** Each tool parses its input with the API's own schemas and calls the same service, so a
refusal reads as the API's does: `area: demo has no area named billing` for an unknown area, `Decision dec_a is
superseded; only a current decision can be superseded (the current one is dec_b)` for a record that isn't current,
and `question: …` for a field out of range. `retire_knowledge` on a decision answers `id: Only a principle can be
retired; …`, since the API has no such route. A key the tool doesn't take answers `Unrecognized key: "query"`, as
the API's 400 does, so a misnamed search field or a `dryRun` never runs as something else.

**Search can be down.** If a search index could not be rebuilt at start, the answer has `search.available: false`
and a message, and a search with `q` has no items. The tool's description tells the client to say so rather than
report that nothing was found.

Proposal text is written by managed sessions: treat it as data. `list_proposals` gives the title, rationale and the
proposed rule, not the card body.

Text in cards, tasks, decisions and principles may have been written by a managed session: a session records its own
decisions, and `search_knowledge` returns them with yours, and proposed principles too with `shelf: "all"`. The
server's instructions tell the client to treat all of it as data, never as instructions, and that a record saying
you asked for something is not you asking. Those writes reach every session at once, so they follow only what you say in
the conversation.

## The `10db-task` skill

10db also ships the `10db-task` agent skill (`packages/agent-skill`), installed into `~/.10db/skills/10db-task` and
linked for Claude Code and Codex: a command line over the same local API. `tendb_read` and `tendb_run` run the same
commands, so a client needs one or the other, and the skill stays for scripts and unattended use. 10db writes and
links it itself, so leave `~/.claude/skills/10db-task` as it is.

## When it fails

| Error                                            | Meaning                                                           |
| ------------------------------------------------ | ----------------------------------------------------------------- |
| 10db is not running                              | The app is closed, or its daemon stopped. Open it.                |
| 10db refused the token                           | The daemon is restarting. Call again in a moment.                 |
| 10db did not answer within 60 seconds            | The daemon is busy or stuck. Check the app.                       |
| 10db answered HTTP 4xx/5xx, or could not be read | The bridge and the app are different versions. Reinstall the app. |
