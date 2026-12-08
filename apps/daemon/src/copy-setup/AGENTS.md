# apps/daemon/src/copy-setup

The copy setup (`~/Agents/notes/10db/specs/2026-11-29-10db-a-pass-runs-in-its-own-copy-design.md` §5.3, state-table rows D, E, F and J):
for a stack project whose app can't start in a pass's copy from what 10db infers, one session works out the
commands once and 10db saves them after checking them itself.

- **The session is a lane of a task 10db makes** (`copySetupTask`, `brief.ts`: its description is the brief, one
  area plus the project-scoped hazards that list commands (so its run starts holding their claims and the guard lets
  its start script run them), `Light` rigor). The task's row carries `tasks.copy_setup_pass_id` (`insertCopySetupTask`, `packages/db`),
  which keeps it off the Board (`listTasks`) and offers its lane the two tools; its workstream is planned in the
  pass's own batch, so it runs in the copy on the project's account, Claude Code or Codex, with that provider's
  judge on each Bash call. Its command env carries `PORT`, `TENDB_APP_URL` (the port 10db picked and wrote to
  `passes.app_port`: `forSession`'s `appPort`, `withAppEnv`), `TENDB_COPY_ID` and `TENDB_COPY_NAME` (the brief says which to use: the name for what a person sees, the id for a fixed 12-hex token). The runner records the lane's
  calls as its task conversation's items, which `session-calls.ts` reads back: what the session did is read from
  those rows, never from the model's word.
- **The brief names where the builder's own stack answers**: the project's App Address (`appUrl`) when set, else says it isn't given, and that try 1 (the copy's frontend against that stack, with a small proxy for API paths when the frontend calls its own origin) needs no Docker; words only, the same for Claude and Codex lanes.
- **The tools** (`tools.ts`, registered in `mcp/server.ts` for that lane only): `save_copy_setup` is refused
  (`takeHandOver`) unless each command's exact text is a Bash call of the session that ran and exited 0 (Claude's
  `exitCode` is filled in `sessions/claude-tool-calls.ts`) and the app command's latest run is after the
  teardown's; it hands the commands to `createCopySetup` and ends the session, nothing saved. `cannot_set_up_copy`
  stores plain words: each line is `maskedProse`, and a line with a backtick or starting with a program the session
  ran becomes "10db tried a command of its own".
- **`createCopySetup().run`**: an earlier session left by a restart is dropped and the copy restored, then the
  task and lane start; a spent budget (20 minutes of the lane's own time, counted only while it runs (`setup-clock.ts`): a wait in the queue, for a free lane or for a claim after a handoff, is not charged), the lane ending without a hand-over, a tool call or a stop end the wait. Whatever
  ended it, the last clean teardown runs (the handed one, else the last run that names `TENDB_COPY_ID` or
  `TENDB_COPY_NAME` and says it takes something down, or a make/npm/pnpm/yarn/just/task target whose name says it takes down a copy, such as
  `copy-teardown`; a plain `make down` is the builder's own stack's and is never replayed), then `restoreCopyToStart` puts the copy back to `pass.startSha` on the pass's own branch
  (`Git.restoreCopy`: HEAD back on that branch, only that ref moved, then `clean -ffdx` keeping only the
  root-anchored directories the cut makes, `seededByTheCut`, worked out from the project's checkout, the seed
  names and the lockfiles at the start commit, never read from the copy; glob characters in a name are escaped; a
  `node_modules` the session made elsewhere goes; a pass branch that became a symbolic ref refuses the restore). With a hand-over, `check` runs the handed
  app command itself in that fresh copy (`runCopyApp`, started shape) and probes the first page route; where the
  project has a dev login it signs in at the copy's own app with the copy's dev login, the handed one or else the
  saved one or the project's (`signedInLoad`), and loads that route; a sign-in that fails there leaves no copy
  sign-in behind. Only a healthy run saves, with one Activity line: the handed app command folded into
  `appStartCommand` (`withCopyBranch`, `foldCommands`: an `if TENDB_COPY_ID` branch, the builder's own text kept
  as the folder branch, a command handed back unchanged not wrapped again) with `copiesRunApp` on,
  `copyTeardownCommand` when the project has none, and a handed `copyDevLoginCommand` folded into
  `devLoginCommand` the same way when the project has a dev login. The tool input keeps its names; the project
  has one field per intent. A command the project's `10db.json` names is never saved: a different one handed in
  answers `cannot` before anything runs (it is changed in the file). An
  unhealthy run runs the teardown again, restores and answers `cannot`; only Try Again re-enters. The last clean
  teardown (the handed one, else the last recorded one) is pinned as the pass's as soon as the session ends, a
  stop included, when none is pinned.
- **The brief runs the saved command first** (`copySetupTask`): when the project's start command runs in copies (`copyStartCommand`), whatever the failure,
  it says to run it as it is, give the call the longest tool timeout (a start may build a database and a tool call has
  its own limit; fall back to a background run with a log under the copy's run folder), keep it and its teardown when it
  brings the app up, and change it only for a failure it shows. A timed-out start never sends a session
  (`pass-apps.ts`: `timedOut` fails the pass at App for Try Again).
- **The setup task holds the project's claims for its run**: its areas are the setup area plus each project-scoped
  hazard that lists commands, so the run starts holding them and the guard lets its start script run those commands. It
  commits nothing, so the runner skips `migrationsBaseFirst` for it (a `held` result would drop the claim, a conflict
  would turn the lane into a merge). Its own check of the handed commands records its log with `copyLog`, read through
  `GET /passes/:passId/copy-log` like the pass app's. While no command prints, that route serves the setup agent's own
  last 20 steps (`setupSessionSteps`: one line per tool call, its tool and subject, or per message, masked; never a
  call's output), read from the pass's open setup task's transcript only.
- `delivery/pass-copy.ts` runs the setup at `setting_up` and, once it answers `saved`, starts the pass's app with
  the saved command like any pass's.
- `save_copy_setup` takes a dev login only for copies (`copyDevLoginCommand`): the brief hands the session the
  project's dev login and asks for one that signs in at `$TENDB_APP_URL` to the copy's own data when the project's
  doesn't. It is handed on, as the other commands are, only as a Bash call of the session that exited 0, one naming
  an account off the reserved test domains is refused unrun (`realAccountProblem`, as `save_dev_login` refuses it),
  and it is checked only at the copy. It runs only in copies (its branch of the folded command), so nothing the
  session wrote runs in the builder's folder, and the folder branch stays the builder's own text; setting a project's sign-in up stays
  `save_dev_login`'s.
  Every run of the saved commands is under the gate runner's sandbox with the project's switches: 10db's
  check and each later copy start (`runCopyApp` over `gateRunner`), the teardown here and at retire
  (`createCopyTeardown` over `gateRunner`); nothing runs one unsandboxed.
- The recorded command is unwrapped from a `sh -lc '<script>'` shell invocation (`unwrapShell`: how Codex can
  record it) before it is compared with the handed text. The last clean teardown (`looksLikeTeardown`: names
  `TENDB_COPY_ID` or `TENDB_COPY_NAME` and says down, or a make/npm/pnpm/yarn/just/task target named like a teardown) is pinned for the
  pass as soon as the session ends, even for a stop, and an earlier session's is run before the restore. The
  setup task's plan is its implement step only, and the sizing and Linear matching listeners skip it.
- **The setup lane runs by its own rules**, recognised by `tasks.copy_setup_pass_id` (`copySetupPassOf` in the runner),
  the same for Claude and Codex lanes. It is a 10-minute errand in a throwaway copy that is restored and never
  committed, so: the guard gets only the project-scoped hazards (`projectScopedHazards`, both the judge's and the sandbox's):
  a copy-scoped one protects nothing in a restored copy and only makes the lane wait, while `migrations` on a
  shared dev database still covers what the app command touches; it hands off at the high ceiling
  (`SETUP_LANE_LINES`, not the project's `handoff_pct`); its prompt carries no craft skills, persona text or
  watchpoints; and the brief's background server uses `trap '' HUP; ... &`, because `nohup` fails in the lane
  sandbox. The 20-minute budget is the only bound on the session: there is no count of tries. A pass the builder
  watches (its copy's setup and its page turns) also starts while the Mac is held for load alone
  (`scheduler.ts`, `Admission.heldOnlyForLoad`, one lane per pass; a low disk, memory pressure or an update's
  drain still hold it), and the runner's start hold for such a lane is the update drain only (`startHoldFor`),
  so the lane the scheduler launched does not park at the load guard. The setup clock does not charge a lane
  parked at a hold (`waitsAtHold`). A self-update does not drain while a pass copy is making, setting up or
  starting (`self-update/AGENTS.md`).
- **A sign-in-only setup** (`isSignInOnly`: a start command copies run (`copyStartCommand`) and a teardown, a project
  dev login with no copy branch (`unfoldCommand`), and the failure that sent the pass to setup was the dev login not signing in at an app that answered,
  `CopySetupStart.signIn`; a setup resumed after a restart is briefed as for an app that did not start) hands the saved app and teardown back unchanged: `takeHandOver` relaxes the run and order checks only when the
  handed app and teardown both equal the saved pair, else each needs a clean run of the session's own; the copy dev
  login always does, and 10db's own check starts the app and verifies the sign-in before saving anything.
- `session-calls.ts` reads a command by both harnesses' names: Claude Code records `Bash`, Codex records `command` (`CODEX_COMMAND`, whose script `unwrapShell` unwraps). A new harness adds its own command tool's name.
- A setup lane's launch brings no base into the copy (`baseFirst` skips it): the copy stays at the pass's start commit, which its teardown is pinned to, and Discard's teardown fails once the copy has moved off it.
