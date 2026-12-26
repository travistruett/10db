# packages/agent-skill

The `10db-task` agent skill 10db ships: `skill/SKILL.md` is what Claude Code and Codex
follow, and `src/` is its command line (`main.ts` is the bundle's entry), which talks to the running app's local
API.

- Every command takes injected deps (`CommandDeps` in `src/commands.ts`): the API, output, git, files. Tests give
  it a fake API (the network is the boundary); the real API is exercised in the daemon's tests.
- Validate a draft with `NewTaskInput` (areas optional) and `TaskPatch` from `@10db/contracts`, never with hand-written field checks;
  only the live checks (areas, `dependsOn`, kinds) and the skill's own rule are local. That rule: `create` refuses a
  draft with no `why`, which the form and the API leave optional, because an agent filing for the builder always says
  why the task matters. It also refuses a blank or multi-line acceptance criterion, which the schema only
  requires to be non-empty. `create` reports every problem (schema, why, criteria, areas, `dependsOn`) in one
  run, so an agent fixes the draft once.
- Keep each command's output lines stable: the skill's instructions and builders' habits read them.
- A write has happened by the time its answer is read, so every command that writes calls `send`
  (`src/sent-action.ts`), which returns nothing when the JSON answer's shape is wrong; the command then prints
  `Sent: ...` with the check to run, never an error or advice to retry. Reads and dry runs throw on a wrong
  shape. `report --save` is a GET and counts as a read here.
- `src/build.ts` bundles `main.ts` with esbuild into `tendb.mjs` beside `SKILL.md` and a `VERSION`
  (a digest of both). The daemon's build script calls it; the daemon itself never imports this package.
- The builder's MCP bridge does: `src/mcp-tools.ts` runs a command as the `tendb_read` or `tendb_run` tool, in a
  process whose stdout is the protocol and whose folder is not the caller's. So a command prints and reaches files
  only through `CommandDeps` (no `console`, `process.cwd()`, `process.stdin` or `fs`), and a relative path resolves
  against `deps.cwd`. `package.json` says `sideEffects: false` so the bridge's bundle leaves out `build.ts` and esbuild.
- The bundle runs on the builder's own `node` (22+), so its esbuild target is `node22`, not the daemon's.
- `goals` reads goals from the list route (`GET /projects/:id/goals`), never `/goals/:id/digest`: opening the
  digest marks the goal as viewed and moves its Δ window, and a read-only command must not.
- The CLI reads the agents' `agent-skill-token` (`AGENT_SKILL_TOKEN_FILE`), never `ui-token`, and never prints it.
- Which routes a command may call is the table's to say (`apps/daemon/src/api/actions/`): the daemon refuses the
  skill's token every one the table keeps for the builder.
- `httpApi` calls the port, and only when that connect fails sends the call through the daemon's file mailbox
  (`src/mailbox-fetch.ts`, named by `daemon.json`'s `mailbox`)
  (`docs/architecture/decisions/2026-12-14-the-skill-reaches-10db-through-a-file-mailbox-when-the-port-is-blocked.md`).
  A body goes in as a copy, never as the agent's path. The request lands by rename; a request the daemon hasn't
  read within seconds counts as no daemon. Neither way in may ask the user to open network access.
- A fetch that failed with no connect error code (`neverConnected`) may have run, so it is reported and never
  sent again through the mailbox: a resend could run a POST twice.
- The token is never written to the mailbox, which other processes of this user can read. It keys the request's
  signature (`skillMailboxSigningText` in contracts), and the `authorization` header stays out of the request file.
- `httpApi` sends `x-10db-answerer: agent` with the skill's version on every call. The daemon holds the skill's token
  as the `agent_skill` principal, an agent's whatever headers it sends (`apps/daemon/src/api/answerer.ts`,
  `docs/architecture/decisions/2026-12-01-the-agent-skill-has-its-own-token.md`).
- `context --require-match` (`src/context-target.ts`) has asked only for `GET /projects` when it refuses, in fixed
  words: a new read `context` makes goes after `requireOneProject`. Plain `context` still lists every project when
  none matches. `context`, `goals`, `batches` and `workstreams` refuse unknown and repeated words themselves.
- `workstreams`, `workstream`, `batches` and `status` only read, and so does `report` unless given `--save` (`src/runs-commands.ts`); `retry` writes, through the
  daemon's own retry, which refuses a run that can't be retried. None branches on the account's provider.
- `workstream <id> --review` (`src/run-review.ts`) prints the newest review verdict on a run and its `standing`,
  from the same single-run read. A recorded rejection is not always a blocker: a retry or send-back leaves it on
  its step while the build reruns, a later run of the step files it in `earlier`, and filed follow-ups keep the
  verdict `reject` (`apps/daemon/src/team/step-flow.ts`). A change there that adds a way past a verdict adds it to
  `standingOf`. Its views name only what it prints, so sessions, summaries and reports can't reach the output.
  `workstream` is a `read`, so its handler refuses extra arguments itself.
- `workstream <id> --review-note` has its own `format` and is the one view that prints a review's summary, since
  only the summary says whether an approval was partial. It picks the review and its `standing` with `--review`'s
  `latestReview` (`src/run-review.ts`), never a rule of its own; `ReviewNoteRunView` takes no default and holds
  no finding, follow-up title or report. The summary is a model's words: paths are replaced and it is never read
  for its meaning. Same on every provider.
- Every `workstream <id>` view (`src/runs-commands.ts`) compares the reply's run ID with the one asked for and
  prints nothing of another run.
- `workstream <id> --wait` has its own `format`: IDs, state, the queue's `wait`, `pausedUntil` and the notice's
  tone and line, from the one single-run read. `WaitRunView` takes no default, so a missing or malformed field
  fails rather than reading as no wait, and every refusal is fixed words. A wait's target is `wait.on` alone,
  never worked out from a line, a notice or a step, and its reservation is `wait.claim` alone, which an app that
  doesn't report it leaves out. Same on every provider.
- `workstream <id> --implementation` has its own `format`: IDs, state, `hasPlan` and the report's summary, time,
  attempt and `current`, or `report: null`, from the same read and with the same fixed-word refusals as `--wait`.
  Which report is the latest and whether it is current are contracts' `implementationReportFor`, and `hasPlan` is
  contracts' `planOf`, never a rule of the CLI's. A plan or a verdict is never printed as a report, and no plan
  text is printed. The summary is a model's words: paths are replaced and it is never read for its meaning. Same
  on every provider.
- `actions`, `action` (`src/actions-command.ts`) and `do` (`src/do-command.ts`) read the app's own table (`GET
  /actions`), so a route added to the app needs no change here. The daemon judges every field and who may send it:
  `do` only puts each where it goes, by the names in the action's schemas, and refuses a field with no place, so
  `--dry-run` is never dropped from a call that would then run. `tendb_read` holds it to actions that read, by
  the table's `reads` and never the method, through `CommandDeps.beforeChange`. It refuses `--out` too: a client may run
  a read-only tool unasked, and that file is written outside the client's sandbox. Same on every provider.
- `do` calls `deps.exchange`, not `deps.api`: its answer may be a picture or an action that asks first. The mailbox
  passes no headers back, so whether an answer is JSON is told from its bytes alone, never its content type.
- `src/machine-status.ts` is the one reading of what holds new work, for `status` (both forms) and `overview`'s
  `machine`. It decides from typed fields: an `update_hold` line is a hold only while `GET /admission` says
  `updateHold`, a missing reading makes `holding` null, and every other status line but the admission's is a
  notice. Never read a line's words to classify it.
- `overview` and `batch` (`src/overview-commands.ts`) print JSON from named fields only (`BatchStateView`). They read
  each list once, never per task or run, and print only after every read answers. A check result comes from the
  stored pull request and required checks, never from a notice or a batch's state. Machine paths in the daemon's
  free text are replaced. On a repair, `requiredChecks.prChecks` comes from the root pull request alongside the
  reported required jobs. The overall check can still be pending when those jobs pass. A name two projects share is refused. Both behave the same on every provider.
  `batch --runs` asks `GET /workstreams?batchId=` only after the project is known to have the batch, and prints
  nothing unless every batch record read is that project's, and every run reads whole, is of that batch and
  project and has an ID no other row has. A task may have several runs.
- `report --project <ref> --json` (`src/report-command.ts`) narrows the machine-wide `GET /night-report` to one
  project in the CLI, and never sends `save`. It prints only the fields `ScopedFigures` names: a report field that
  can carry another project, a title, a card or free text stays out. It refuses a repeated or unknown flag before
  it calls the app. It behaves the same on every provider.
- `project --app` (`src/project-app-command.ts`) has its own `format`: from one `GET /projects`, whether each app
  setting is there and where a copy's comes from, never a command or path, and fixed words for every failure. It
  decides with contracts' `folderCommand`, `copyStartCommand`, `copySignInCommand` and `unfoldCommand`, so a
  change to what a copy runs belongs there. It reads configuration only and claims nothing about a run. The guide's
  example is compared with the real output by `apps/daemon/test/agent-skill-app.test.ts`. Same on every provider.
- `areas` (`src/areas-command.ts`) repeats the daemon's `classifyPath` (`apps/daemon/src/guard/paths.ts`): glob
  matching is contracts' `areaGlobCovers`, but the catch-all rule and this host's case folding are written twice.
  A change to either rule changes both; `apps/daemon/test/agent-skill-areas.test.ts` compares them. It takes its
  paths by `repoPath` (`src/repo-path.ts`), as `pages --file` does.
- `pages` (`src/pages-command.ts`) judges files, routes and a proposed page with the daemon's own functions from
  `@10db/contracts` (`page-routes.ts`, `areaRolesProblem`), never a copy of them. It parses `GET /projects` with a
  view naming only what it prints, so a project's commands and account can't reach its output, and it never writes.
  `--preview` (`src/pages-preview.ts`) chooses its routes with contracts' `selectPictureRoutes` and
  `keptReportedRoutes`, the daemon's own, and only explains what they chose. `--file` is judged by spelling alone.
  `--task` reads that one task's areas (`readOwnTask`) into the same preview, and every refusal of its two
  reads is fixed words: no server text, and nothing of a task or another project.
- `pictures` (`src/pictures-command.ts`) reads `GET /tasks/:taskId/picture-summary`. It takes one exact `TaskId`, calls
  `deps.api` itself rather than `call` (which echoes zod messages and server bodies), and prints only what the
  strict `TaskPictureSummary` contract parses for the task asked about. Every refusal is fixed words by HTTP
  status; only `AppUnreachableError`'s own words (what the skill read on this Mac) pass through.
  `apps/daemon/test/agent-skill-pictures.test.ts` runs it against the real daemon.
- A command that takes a project's name chooses with `projectsNamed` (`src/project-ref.ts`): the project with that
  ID, else those with that name, refusing more than one; an ID-shaped ref is never read as a name. `eval-run` spends
  money, so it takes the exact ID (`projectWithId`), and a new command that spends does the same.
- `eval-run` and `eval-runs` (`src/eval-run-command.ts`) start and read a suite's live eval: `eval-run` reads the
  preview (`GET .../evals/:suiteKey/live`) and billing (`.../live/billing`), then `POST .../live/runs` with the
  preview's hash and no account, so the daemon picks who pays (the project's account when it can pay for the suite's
  key, else the default account, else the first that can) and the output names it; `--cap` only lowers 10db's
  default, and the daemon refuses the skill's token a named account or a higher cap. `eval-runs`
  reads `GET /projects/:id/evals/live/runs`. Stop and sweeps stay the builder's
  (`docs/architecture/decisions/2026-12-12-the-agent-skill-may-start-live-evals-within-the-cap.md`); their output
  lines stay stable like every command's.
- `task`, `inbox` and `inbox-item` (`src/detail-commands.ts`) print only the fields their views in
  `src/api-views.ts` name, and never a card's `detail`: a field taken from it is named in `cardOf` and parsed. The
  answer rules stay on the server. A closed card is found by reading the whole Inbox, only when the open list
  misses it.
- A card's `outOfMoves` (`src/out-of-moves-summary.ts`) is read with contracts' `OutOfMovesDetail` and repeats the
  daemon's one builder-only kind (`apps/daemon/src/inbox/agent-answers.ts`): a change to either changes both.
  `apps/daemon/test/agent-skill-details.test.ts` compares them. Its `decider` is never permission to answer.
- `task --progress` (`src/task-progress.ts`) has its own `format`: IDs, states and holds from one `GET /tasks/:id`,
  never a title or other text, and fixed words for every failure. It passes on the daemon's unmet dependencies and
  latest run; it never works out for itself whether a prerequisite has landed. Same on every provider.
- `task --board` (`src/task-board.ts`) has its own `format`: `GET /tasks/:id` for the project, then that list with
  `?taskIds=`. A settled row's counts and holds are null, never zero. Its text loses local paths and URLs. Same on
  every provider.
- `tasks` (`src/tasks-command.ts`) has its own `format`: one `GET /projects`, one task list (`?history=all` only
  with `--all`), rows parsed by contracts' `TaskRowDto`. `rowsOf` first reads what that shape drops: a row naming
  another project, or a settled row not done, refuses the list. The list never holds a cancelled task, so no help
  or guide may say `--all` shows one. It matches the title alone, literally, and prints only the
  fields `matchOf` names. It parses its own line before it calls the app, and every refusal is fixed words.
  `apps/daemon/test/agent-skill-tasks.test.ts` runs it against the real daemon. Same on every provider.
- `linked` (`src/linked-command.ts`) prints JSON with its own `format`. A task's `external` kind and id are the
  only match, never a title, dependency or URL in text. It reads the project's whole task list once, however many
  keys, and prints only after every read answers: a missing link is `found: false`, a failed read exits 1 with no
  output. It behaves the same on every provider.
- `SKILL.md` is the guide: when to use a command, how to draft a task, what to leave to the builder. Keep it under
  200 lines, since a session reads all of it at once. What one command takes and answers with, its example and what its
  answer doesn't prove go in `src/notes/`, which `help <command>` prints below the options; the MCP bridge serves the
  same text. `help --json` leaves the notes out: a program needs only signatures. `SKILL.md` still names every key of
  `COMMANDS`, and `src/skill-doc.test.ts` fails when one is missing.
- Every command has an entry in `src/command-specs.ts` (`COMMANDS` is typed by its names): signature, effect,
  summary and options. A usage error takes its signature from `usageOf`, never its own string; a new flag goes
  there too. A command with a trailing free-text note sets `noteFrom`.
- A command that isn't `read` declares what it takes in its spec's `accepts`, and `runCommand` refuses anything else
  (`src/command-arguments.ts`) before the handler reads a file or calls the app: a new flag is added there, or the
  command refuses it. `report` parses its own (`OWN_PARSER`), by the same rule for what reads as an option.
- `help`, `<command> --help` and `--version` (`src/discovery.ts`) are answered by `main.ts` before `runCommand`,
  and read nothing but the skill's own `VERSION`. `help --json` is read by programs: renaming or removing a field
  raises its `format`.
- `create` and `edit` take repeatable `--attach <path>`: each file is checked locally (a regular file, not empty,
  within `ATTACHMENT_MAX_BYTES`), then sent once the task exists as a `FileBody` (`src/connection.ts`), a raw
  octet-stream body read from disk as it goes, never JSON. A refusal (400 or 413) is printed and the rest still go;
  any refusal exits 1.
