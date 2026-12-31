# onboarding

What 10db works out of a project's app when it is added: one run per project, kept as the app-setting
`onboarding:<projectId>` (`run-record.ts`, zod `OnboardingRecord`) and read by the window as `OnboardingRunDto`.

- **Notice reads, never runs.** `repo-facts.ts` reads the repository at one commit from the object store
  (`Git.filesAt`, `fileAt`): `refs/remotes/origin/<base>`, else the local base branch for a project with no origin.
  No model, no working tree, no command. `compose-facts.ts` and `make-facts.ts` are its pure parsers: compose `name:`,
  published ports, profiles and shared volumes; Makefile targets, start variants (`make up EXTRAS=1`: a recipe line
  that passes `--profile <p>` to an `up`, with the variable it names).
- **`draft-rule.ts` is pure** and drafts `10db.json`'s actions in this order: the base's file, Settings, the
  conventional make targets and package scripts, a framework's serve command with `http://localhost:${PORT}`, a
  Procfile's `web`. Those last two run in the foreground and never return; the start is up while they serve
  (`../pictures/foreground-server.ts`, which has to know a framework whose dev command starts its server as a child).
  A compose stack that publishes a port and has no start of its own gets no app command: a copy needs its own project
  name and port, so the draft says so and stays a stack (`noApp` false, `fixedComposeName` set).
  The variant is never in the draft's command; it is recorded in `variant`.
- **The fixed-name guard.** `fixedComposeName` is a compose `name:` that the start (`start-guard.ts`) does not
  adapt to the copy: no `TENDB_COPY_ID`, `TENDB_COPY_NAME`, `TENDB_PLACE` or `TENDB_COMPOSE_PROJECT`, and no `-p` or
  `--project-name`. Prove refuses to start such a stack, since `compose up` from it would take over the builder's own.
- **What a teardown may delete.** `teardown-risk.ts` says why the copy's teardown may delete data of the builder's own
  stack: a volume with a fixed `name:` (compose's `down -v` deletes it whoever made it, unless it is external), the
  volumes of a stack the teardown does not name for the copy, or a volume `docker volume rm` names outright. Prove
  refuses it before the copy is made, because the runtime's check of what stood before a copy sees containers, and a
  stack that is down with its volumes kept has none. It fails closed: a teardown Notice could not read whole counts as
  deleting, and a compose file renames another's volume for the copy only when the teardown loads it later.
- **`noApp`** ends the run `no_app` with one sentence and no card or notification.
- **One run per project.** `onboarding.ts` owns it; every start goes through `start`, which joins a run in flight.
  `stop()` aborts the runs and waits. A run that was aborted stays `noticing` until `recover()` starts it again.
- **Prove** (`prove.ts`) holds an onboarding target through the runtime (`through: Picture`, never asking: with no
  room it waits, saying what is short in the runtime's words, and names the apps that could stop; `startAnyway` ends the wait), maps the hold's phases and its verdict to rows (`app_*` to Start,
  `sign_in_*` to SignIn, `page_*` and `picture` to Page), then releases, retires the copy and looks for what is
  left (`leftovers.ts`: a listener on its port, a process working in its folder, a container of a stack started
  from it). It never starts a stack whose draft has a `fixedComposeName`.
- **A failure is the machine's by kind, never by its text.** `Proved.environment` is set only when the hold says the
  sandbox refused a command Docker (`dockerRefused`, carried from the gate runner's result) or the daemon's picture
  browser is refused (`ProverDeps.browserRefused`). A command's output is the project's to say anything in.
- **`AppRuntime.takenStack`** is the engine-side defence behind the guard: after the start it names a compose stack
  that stood before the copy, wherever it was started from, and runs from the copy now, which fails the Copy row. The
  runtime keeps the copy's teardown off that stack however the run ends (`../app-runtime/AGENTS.md`). `tookOverAt`
  keeps the commit in the record, and `prove_app` refuses a branch with nothing changed since it. Notice names an unnamed compose file below the root for
  its folder, lowercased, so the guard treats it as fixed.
- **The draft's commit** (`branch.ts`) is made on `baseSha` by `10db` after a proof and kept at
  `refs/10db/onboarding/<projectId>`; a draft equal to the base's file makes none and the run ends `committed`. The
  record is written first, then the picture (0600), then the ref; `recover` keeps the ref again when only it lags.
- `halt` ends a run in flight as `failed` at the row it was running or fixing; `forget` (project archived) also
  retires its copy and keeps the tip under `refs/10db/abandoned/`. `recover` runs after the runtime's sweep: noticing starts again, proving
  proves again at the same `sha`.
- Sentences go through `maskedProse`, never an env value.
- Keep `copyStartAvailable` (`onboarding.ts`) in step with pass startup (`passStart` in `daemon/services.ts`): both
  count a proved file-only draft with its copy profile.
- **The Inbox item and Not Now.** `inbox/onboarding-card.ts` raises one card per project (`foldKey` `onboarding:<id>`,
  `refresh`) from the service's `ended` for `proved` and `failed` only, and closes it for any other end or a forgotten
  project. Its `detail.opens` (`to: 'onboarding'`) opens the Workbench start page's checklist. `POST …/not-now` records
  `notNow` on a proved run and closes the item; the run stays proved.
- **Commit** (`commit.ts`) runs only on the builder's click (`POST …/onboarding/commit`; a second click joins the
  first). A pull-request project pushes `10db/add-10db-json` through `pushCommitTo` with `expect` (the branch's tip
  as 10db read it from origin, `null` when it has none) and opens or edits the pull request (`project-file/propose-pr.ts`);
  a local-delivery project lands the file in the folder with `landBranchRange`, under a reservation of the
  folder, with an operation id so a rerun finds its commit. A file-only branch is made again on the base as it is
  at the click (a pull request) or lands from the proved tip, which refuses a base that changed `10db.json` since
  the proof. A branch with other edits commits its tip. Of the base's file's other top-level keys, those the
  schema names (`PROJECT_FILE_KEYS`, such as `copy`) are kept and the rest dropped: the schema is strict, so one
  unknown key would leave the committed file unusable. The checklist's file diff is taken the same way. A branch on
  origin that holds anything but 10db's own commits is refused with a sentence and left alone; an open pull request
  whose head is one 10db commit changing only the file is adopted.
- The record keeps `pending` (what a restart looks for) and `closedSha` (the tip of a closed pull request's branch,
  which the next push leases). The minute sweep (`watchCommit`) reads the pull request: merged marks the commit
  merged, closed unmerged takes the run back to proved, drops `pending` and raises an Inbox item saying so.
  `recover` finishes a `pending` commit from proved, or from committed and unmerged (a re-push of an open pull
  request), where it reads the pull request and the base first so a merged or closed one gets no second one.
- **A folder landing nobody pushed is proved again** when a path the run reads moves, if it changed `10db.json`
  alone. The new run holds it as `landed` (`run-record.ts`). While the base's file is as it was at that proof and
  the folder's base branch still holds the landed one, Notice drafts from the landed file, and a proof that leaves
  it unchanged ends `committed` with the same commit, offering no Commit. Otherwise the base wins.
- **A base file's `copy` profile is the draft's `profile`**, kept as it is (Notice drafts none): it makes `fromFile` true and `noApp` false, `fixedComposeName` null, and rides the proof through `AppTarget`'s `profile`, which `runProject` lays on `repoFile.copy`. A start or sign-in command a repair hands over drops the profile's own.
- **Repair** (`repair.ts`, `brief.ts`, `repair-tools.ts`): a failed proof of a run with `repairAllowed`, whose account is not
  blocked (`Repair.blocked`: among other things, 10db's copy of the account's agent tool is not ready,
  `environment/tool-ready.ts`), goes to `repairing`. A hidden task (`tasks.onboarding_project_id`, `isSetupTask`) runs as a lane in a
  worktree of its own on branch `10db/work-out-app`, cut at the draft commit (an earlier session's edits on this base go on; a
  branch from another base is kept under `refs/10db/abandoned/work-out-app-*`). The scheduler ranks it as work the builder
  watches. It implements only (no gate, no base merge), Light rigor, project-scoped hazards, may edit files in no area
  (`editsUnowned`), and runs with `sandboxDocker` false in its sandbox and judge. Its task is hidden, so it ends with no
  check, failed or held card: `verify` and a blocked report with no question leave it `VERIFYING`, which `over` reads as ended
  and `end` cancels, and `flagFailedRun` skips it. A one-way-door question still raises its card. `prove_app` (`proveLane`) refuses a dirty tree, a HEAD off the run's sha, an
  unparseable 10db.json and a HEAD with no app, reads the draft at HEAD (so the fixed-name guard and variant are HEAD's), proves
  through the prover (a proof joins one in flight for the same HEAD; a different HEAD is told one runs) and waits at most
  min(tool timeout - 60 s, 10 min). A pass is one record write, the picture, the ref, then the run ends the lane; `recover`
  ends any session left open and re-attaches a living lane. `cannot_work_out` fails the run with masked words; a lane that ends
  without either fails "The setup session ended without a proof", a spent 30-minute clock "ran out of time". Try Again after a
  session proves the branch tip (`record.tip` is the branch tip while `sha` stays the base). Open as a Task is a normal Board task
  carrying the failure, tail and draft; a run has one until the builder removes it, and the next click makes another.
- `setup-clock.ts` charges only the lane's own running time, and `session-steps.ts` reads the session's steps from
  its task's transcript, both harnesses' (`unwrapShell`: how Codex records a command). `nohup` fails in the lane
  sandbox: a brief that asks for a background server uses `trap '' HUP; ... &`.
- **Refused hosts and rounds** (`prove.ts`, `run-hosts.ts`, `unlisted-hosts.ts`). The gate every copy command runs under is wrapped by `createRunHosts().gate(...)`: it notes each host the sandbox refused a watched copy (every one, and for a run that exited 0 or timed out too) under the step the proof is at (`RunHosts.step`, set from `onPhase` and `onPlaced`), so a failed step's `blockedHosts` are only its own commands' and a step that fails before its command runs has none; a kept Start's later refusals by the app's own processes are read at release from `GateResult.blockedHostsNow`. The repair is skipped for the Allow button only when such a command was refused and then failed (`Proved.refusalFailed`); a step refused a host it exited 0 for (telemetry) and failed some other way is still repaired. It also gives the copy's runs extra in-memory `SandboxNetworkAccess` rules. A failed proof with `blockedHosts` is proved again, at most three rounds and only while a round adds a host: hosts of the public-download families (`familiesFor`, with `baseHasFile` reading origin's base) and the hosts the limits judge clears (`createUnlistedHostJudge`, send-data-out, once a round) are allowed for the proof, never stored, and listed as `runHosts`. A host the builder removed (`removedNetworkHosts`) is never allowed. Rounds re-prove from a fresh copy. A repair's `prove_app` goes through the same rounds. A failed row never keeps the round's "trying again" line.
- **Allow and Set Up Again** (`POST …/onboarding/allow-hosts`) stores the hosts as builder rules and retries; **Commit** keeps the run's hosts as `setup` rules unless `keepHosts` is false. An unchanged run has no Commit, so it keeps its public download families as it ends and offers **Keep** (`POST …/onboarding/keep-hosts`, `keepJudgedHosts`) for the hosts the judge cleared: without that click none becomes a project rule. A setup run turns Docker on for a compose project (`dockerTurnedOn`, no card) unless the builder turned it off (`decisions/2026-12-10-app-setup-turns-docker-on-for-a-compose-project.md`).
