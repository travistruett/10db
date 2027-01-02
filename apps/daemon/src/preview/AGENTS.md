# apps/daemon/src/preview

- Pass apps (`pass-apps.ts`, `createPassApps`; a pass runs in its own copy): one app per pass, in the pass's copy,
  on a port 10db picks (`freePort(app_port)`, written before the start) and the sandbox sets as `PORT` and
  `TENDB_APP_URL` (`withAppEnv`, `GateRunInput.appPort`; loopback stays the project's switch). It runs, in order, the
  project's copy app command (started: the address it prints), else the preview command when it names `PORT`, else
  the command `inferServeCommand` finds (saved to `previewCommand` with one Activity line when it names `PORT`),
  else the preview command as it is with `PORT` set, else no app. A compose service that builds or mounts the web
  package (`compose-web.ts`) answers `stack` before any served try. Healthy is the first page route answering below
  500 within 3 minutes and, with a dev login, a signed-in load that stays on it; a 500 or a sign-in
  landing, an `appStartCommand` or a failing copy app command is `stack`, except one that ran out of time, which fails the pass at App for Try Again (a slow command is not a wrong one). `copyLog(passId)` is the cut's note (`copyNote`: optional files left out), then the masked tail of the running command's log (`GET /passes/:passId/copy-log`, only while the copy is starting). A sign-in landing's words carry why the
  dev login didn't sign in (it printed an address on another origin, it failed, or the page was sent away), so the
  setup it sends the pass to starts from the cause. Its processes are in a ledger (`ledgerPath(passId)`, while
  healthy: what a QA step's browser trusts); an exit
  after it was healthy restarts at most 3 times in 10 minutes (`restart-budget.ts`), then the header's
  `preview-server` notice says "The preview stopped" with the output's tail and Restart Preview. A start that fails
  once the copy was ready says so at once and is tried again after 2, 30 and 120 s (`AGAIN_AFTER_MS`, as a review
  link's app is): after an update or a login, Docker or a database may come up later than 10db. Only an app that was
  run is (`PassAppUp.ran`): not a start that waits for memory, was refused, or never got to the app. A retry or Restart Preview that gets the app up runs `verify` again.
  A first page that failed or took no picture is checked again after 30 and 120 s (`CHECK_AGAIN_AFTER_MS`), each time once
  the Mac is not overloaded: after an update every app starts at once, and the load guard declares an overload later than
  a page runs out of time. A failed sign-in is not, since each failure counts towards its repair. Once the copy was
  ready nothing here writes a copy state. Words carry no command. It stops at a retry, a restart, `retiring` and
  shutdown; a started daemon runs `ensure` again for each ready pass. Shutdown calls `stopAll`, which ends every app and start it holds, not only a live pass's: an abandoned pass's app is not stopped by its row.
- Startup and verification resolve the pass-app record directly. There is no in-memory draft cache.
  A healthy inferred preview command is saved only if the project's value still matches the input
  used for inference. A broken record during verification leaves an actionable verdict.
- A `10db.json` in a pass app's start (`../project-file/AGENTS.md`): the port is picked and written before the
  file's `setup` action, which runs once per command in a daemon run with the port the app then gets.
  `setupAction(passId)` names the action running now, and `PassChanged` is emitted when it begins and ends.
  Its failure answers `setupAction: true` with `stack` false. A failing copy app command the file names, or a
  sign-in landing when the file names `signIn`, is also `stack` false: the pass fails at App with the output,
  and no Work It Out repair is started for it.
- The hold (`startPreview`, `decisions/2026-11-11-10db-runs-the-preview-while-a-pass-is-open.md`): the project's
  `previewCommand` in Your folder at the project's app address, run only while a hold keeps it, for pictures taken
  outside a pass (`hold(projectId, say)`: up to 5 minutes past the last ask; it waits at most 60 s for the app and
  stops early when nothing can serve it). It passes `appPort` = the address's port, so a preview command rewritten
  to name `PORT` serves where it always did. It starts nothing when something answers at the address already
  (`probe.ts`) or the project lacks Allow localhost (then what a header would say goes to `say`), restarts an exit
  at most 3 times in 10 minutes, and ends with the hold. A picture that finds nothing answering calls `onNoAnswer`
  (`lost`), which holds it. `POST /projects/:id/preview/restart` restarts the open pass's app and the hold.
- Worktree previews (`worktree-preview.ts`, `worktree-port.ts`,
  `decisions/2026-11-30-a-worktree-check-runs-the-preview-on-its-own-port.md`): `createWorktreePreviews().serve`
  runs the project's `previewCommand` in a lane's worktree for one `check_design`, through the same unslotted gate
  runner and ledger, on a free loopback port that is not the app address's, the daemon's or another worktree
  preview's. The command gets `export PORT=<port>` ahead of it, the app port's whole-number occurrences on its
  command line moved to the new one (`vite --port 5173`, `next -p 3000`), and `TENDB_APP_URL` at the new address.
  It waits up to 120 s for that address; a nonzero exit, or the deadline (saying the command can't take another
  port when the shared address started answering instead), answers why, which `check_design` passes to the lane.
  It needs Allow localhost. The check stops it in `finally`; the lane's session signal and shutdown stop it too.
- Served command (`serve-command.ts` pure, `serve-inputs.ts` reads): `webPackageOf` picks the
  nearest package with a `dev`, the preview command's script or `start` for the page files (most files wins);
  `inferServeCommand` runs a single-command script through `<pm> <in-package flag> exec <cmd>` with its own port and
  host args replaced by the framework's table, and runs a chained or unreadable script by name with `PORT` alone
  (`namesPort: false`). `readServePackages` reads every `package.json` at the start commit through the
  `PackageJsonFields` schema; a file that doesn't parse counts as absent, and a copy's working tree is never read.
- A pass's app is up when its first page route answers below 500 (`waitHealthy` no longer signs in); a start first asks the copy apps' memory budget (`PassBudget`, the app runtime's `admitPass`) and a start that does not fit writes the pass's `copy_wait` (`memory`, with the ask) and ends with `up: false` and `ask`. `verify(passId)` runs the steps after the app through `app-verify/` (sign-in, then the first page), writes the verdict (`passes.copy_verdict`) on every exit unless a newer check superseded it, and a check that throws writes a `picture` verdict. `verifying(passId)` says one runs. `decisions/2026-12-08-a-pass-is-ready-when-its-app-answers.md`.
