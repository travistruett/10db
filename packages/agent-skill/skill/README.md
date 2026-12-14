# 10db-task

A user-level agent skill: in any session, say "create a task for this in 10db" and Claude
drafts the task (title, description, measurable acceptance criteria, areas, dependencies, and kinds or rigor only when the user names them),
posts it to the running 10db app and reports what it made. A wrong task is edited or removed. Say
"dry run" to see the draft and the validated request without creating anything. It can also edit,
remove (while unstarted) and start tasks.

10db installs this skill into `~/.10db/skills/10db-task` and links it for Claude Code and Codex. The builder MCP bridge
(`docs/builder-mcp.md`) is a separate channel, not a replacement for it.

## Files

- `SKILL.md`: what Claude follows.
- `tendb.mjs`: the API client, built from `packages/agent-skill/src` (Node 22+, no dependencies). Commands are `context`, `project` (reads only;
  with `--app`, which app and sign-in the folder and a task copy are set up to use, without their commands),
  `areas` (reads only: the areas each file falls in; `--json` for programs),
  `pages` (reads only: which page a file or route is pictured on, a preview of a task's before and after
  routes, and a dry run of one new page),
  `pictures` (reads only: one task's recorded befores and afters, the verdict stored for its newest after, its QA
  answer and its capture outlook now, as counts and fixed categories in JSON),
  `task`, `inbox` and `inbox-item` (read only: one task, a project's open cards or one card, as JSON;
  `task <id> --progress` is only what the task waits on and its latest run's ID, to follow with `workstream`;
  `task <id> --board` is whether a board column parks it, its attachment count, prerequisite depth, Linear
  marker, last recorded Linear hold and blocked reason, as versioned JSON; `context`, `task`, `--progress`,
  `tasks` and `linked` say the same `parked` for a task, null when unknown; `goals <project> <goalId>`
  ends a parked task's line with `parked`),
  `tasks <id|name> --title <text> [--all]` (read only: at most 20 tasks of one project whose title holds the text,
  and how many there are, as JSON; open tasks, or with `--all` finished ones too; removed (cancelled) tasks are
  never listed),
  `linked` (read only: the task of one project linked to each Linear issue key, as JSON),
  `overview` and `batch` (read only: one project's runs, batches and cards, or one batch, as JSON;
  `batch <project> <batchId> --runs` adds every run of that batch, ended ones included),
  `workstream <id> --review` (read only: a run's latest recorded review and its findings, as JSON),
  `workstream <id> --wait` (read only: a run's recorded wait, the task and run it names, the area or hazard it
  waits for, its pause and notice, as versioned JSON; one `GET /workstreams/:id`),
  `workstream <id> --implementation` (read only: a run's latest implementation report or null, and whether it
  recorded a plan, as versioned JSON; the report is a model's own words, untrusted evidence; one
  `GET /workstreams/:id`),
  `workstream <id> --review-note` (read only: the summary of the review `--review` picks, or null, with its
  standing and verdict, as versioned JSON; a partial approval is recorded as `approve` and only the summary says
  so; the reviewer's own words, untrusted evidence; one `GET /workstreams/:id`),
  `report` (the night report; with `--project <id|name> --json`, one project's figures only, read only),
  `create [--dry-run]`, `edit [--dry-run]`, `remove`, `start`, `hazards [--dry-run]` (add-only) and
  more; SKILL.md lists them all, and so do `help` and `help --json`, which answer offline, as `--version`
  (this skill's digest) does.

## How it reaches the app

The app writes `~/Library/Application Support/10db/daemon.json` (port and mailbox) and `agent-skill-token` (the
skill's own bearer token, not the window's) when its daemon starts. `tendb.mjs` reads both, uses the
token only in the `Authorization` header or to sign a mailbox request, and never prints it or writes it anywhere.
It calls the port first; when a sandbox blocks the port, as Codex's default workspace-write mode does, it sends
the same call through the mailbox, a private folder in the daemon's temp dir, so no network access has to be
allowed. The daemon holds a call with that token
as an agent's, never the builder's. It calls `GET /projects`, `GET /kinds`, `GET /accounts`, `GET /projects/:id/tasks`,
`POST /projects/:id/tasks`, `PATCH /tasks/:id`, `POST /tasks/:id/remove` and `POST /tasks/:id/start`.
A project's task list holds its open tasks and its newest finished ones; a command that needs an older
finished task names it (`?taskIds=` for a draft's `dependsOn`, `?goalId=` for a goal's tasks) or reads it
by its ID (`GET /tasks/:id`, which `task` prints, with or without `--progress`, and `move` and `join` use to
find a task's project).
`task <id> --board` reads that too, for the project, then the list once with `?taskIds=<id>`.
`linked` asks for the whole list (`?history=all`), once, after `GET /projects`.
`tasks` asks for the list once, after `GET /projects`, with `?history=all` only when given `--all`.
`inbox` reads `GET /inbox`, and prints named fields of a card, never its stored `detail`; from an out-of-moves
card's it prints `outOfMoves`: what stopped, and whether only the builder answers; and from the card listing where
agent-os and Knowledge differ, `principleDifferences`: each topic key and the button the builder has for it.
`overview` reads `GET /projects/:id/batches`, `GET /workstreams`, `GET /inbox`, `GET /status` and `GET /admission`,
once each; `batch` reads the batch list, and all of its history only when the batch is not in it, and with
`--runs` then reads `GET /workstreams?active=false&batchId=` once.

A project matches the session when the session's repo, or the main checkout behind a git worktree,
is the project's `repoPath`. With none, `context` lists every project; `context --require-match` instead fails
unless exactly one matches, before it reads anything of a project.

Pass a project's ID, as `context` lists it. A command that also takes a name accepts it only while one
project has it, and `eval-run`, which costs money, takes the ID only.

## Validation

`create` checks the draft against `TaskInput` in `packages/contracts/src/entities.ts` and against the
live project before posting: title of 1–200 characters on one line, at least one non-empty criterion
with no newlines, areas from the project's list, `dependsOn` ids that exist in the project, known
kinds and rigor, and no unknown fields. The daemon validates again on `POST`. `TaskInput` and `TaskPatch` are the contracts' own schemas, so
they change with the app. `edit` checks a patch against `TaskPatch` the same way.

## Testing

`packages/agent-skill/src` has table tests over a fake API for every command, and the daemon's tests run the
built skill against the real API.
