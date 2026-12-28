# The builder MCP is the one channel, and it runs the skill's own commands

- **Date:** 2026-12-14
- **Amends:** decisions/2026-10-29-builder-mcp-endpoint.md, decisions/2026-11-14-10db-installs-its-agent-skill-on-launch.md
- **Amended by:** `decisions/2026-12-25-the-windows-token-is-never-on-the-disk.md`, for the token its bridge sends
- **Amended by:** `decisions/2026-12-25-10db-adds-its-own-tools-to-claude-code-and-codex.md`, for the install, now built
- **Amended by:** `decisions/2026-12-25-an-agents-tools-are-the-commands.md`, for the endpoint's tools, now gone

## Decision

**Brief.** Anyone who has added the `10db-builder` server can do through it everything the `10db-task` skill
does. 10db registering that server by itself is designed below and not built. The call to disagree with: a
command's file arguments are read with your access, and your client's approval of the tool call is the guard.

### Channels

The stdio bridge (`builder-mcp.mjs`) offers the daemon's `/builder/mcp` tools and two of its own, `tendb_read`
(marked read-only) and `tendb_run`. Each takes `{command, args, cwd}` and runs the code `node tendb.mjs` runs,
with `agent-skill-token`, so a command's checks, refusals, route allowlist and authority (an agent's, never the
builder's: decisions/2026-12-01-the-agent-skill-has-its-own-token.md) are the CLI's. `ui-token` is read only for
the endpoint's tools. `tendb_read` runs only commands whose effect is `read`, and help.

| Builder action                                                                    | Carried by                                |
| --------------------------------------------------------------------------------- | ----------------------------------------- |
| `context`, `project`, `areas`, `pages`, `pictures`                                | `tendb_read`                              |
| `task`, `tasks`, `linked`, `inbox`, `inbox-item`, `knowledge`, `goals`            | `tendb_read`                              |
| `workstreams`, `workstream`, `batches`, `batch`, `overview`, `status`             | `tendb_read`                              |
| `eval-runs`                                                                       | `tendb_read`                              |
| `create`, `edit`, `remove`, `start`, `move`, `join`, `next`, `hold`, `close`      | `tendb_run`                               |
| `cancel`, `retry`, `ship`, `abandon`, `answer` (the kinds an agent may answer)    | `tendb_run`                               |
| `goal`, `plan-import`, `decision`, `principle`, `supersede`                       | `tendb_run`                               |
| `hazards`, `quarantine`, `evals`, `eval-run`, `report`, `export`                  | `tendb_run`                               |
| `start_shape`, `list_proposals`, `retire_knowledge`, `withdraw_knowledge`         | the endpoint's tool only, with `ui-token` |
| Other project settings, proposal verdicts, stopping an eval, builder-only choices | the app only (`builder-only-settings.ts`) |

The daemon refuses `quarantine` to the skill's token on either channel, since that token patches only a
project's `hazards`. The endpoint's other tools do what a command also does; they stay until one set replaces
the other.

### Install (designed, not built)

- On each launch, on the default data dir, with Settings' "Agents in any repo can use 10db" on, 10db registers
  `10db-builder` at user scope for Claude Code and for Codex: the app's node and its bundled `builder-mcp.mjs`,
  added with each tool's own `mcp add`, never by editing its config file.
- The rules mirror the skill link's (`apps/daemon/src/agent-skill/install.ts`): add it when missing; rewrite
  only an entry that is 10db's own (a hand registration with the documented paths is one); never touch another;
  with the switch off, remove only its own. A tool that isn't installed is skipped, and Settings says so.
- A managed session never loads it: a name starting `10db` is already held back from the builder's servers.

### The skill

The CLI and skill stay, for scripts and unattended use. The skill's text becomes guidance over these tools
later.

### Accounts

The same on a Claude plan, Bedrock, an API key and Codex: the client starts the bridge over stdio. Being outside
the client's shell sandbox, it needs no localhost network allowance in Codex.

## Why

- **One copy of the rules.** The skill's checks (a draft's `why`, the add-only hazards merge, redaction) live in
  the command code. Porting some 45 commands into the daemon's tools would write them twice and drift.
- **Two tools, not one per command.** A tool per command costs every session context for commands it rarely
  uses. Two still let a client tell a read from a write.
- **Reach, not more authority.** The commands carry the token and route list they have in a shell, so MCP adds
  no action an agent didn't have with the skill.
- **Files.** `--attach`, a brief and `export` work as in a shell the client doesn't sandbox, as `import_plan`
  already reads a bundle. A path wall here would be one Claude Code doesn't have.
- **Each tool's own `mcp add`.** Their config formats are theirs to change.
