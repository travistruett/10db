# Task 7: the copy's app, one per pass, on a port 10db picks, healthy before the pass opens

Read the index's Brief and Global Constraints first. Size: Core (the sandbox, recovery). Track B, after tasks 3
and 6. About 600 lines.

**Files.**

- New `apps/daemon/src/preview/pass-apps.ts` (`createPassApps`), `preview/free-port.ts` (moved from
  `review-preview/guest-preview.ts`, which imports it from there).
- `apps/daemon/src/preview/preview.ts`: keyed by pass, run in the copy, at the copy's port; its per-project run
  in Your folder and its Allow localhost refusal go (spec §9); its notices lose the command (spec §5.4).
- `apps/daemon/src/sandbox/command-env.ts` (`withAppEnv`), `sandbox/gate-sandbox.ts` (apply it last, beside
  `withCopyId`; open the copy's tracked `.env*` files with `dotEnvReadable`),
  `verify/gate-runner.ts` (`appPort`).
- `apps/daemon/src/pictures/copy-app.ts`: the started shape passes `appPort`.
- `apps/daemon/src/pictures/`: `signedInLoad` for `PassAppsDeps` (the dev login in the copy with `TENDB_COPY_ID`
  and `TENDB_APP_URL` through `signIn`'s `PictureSite`, its state `copy-<copy id>.json`, as a local copy's is) and
  `forgetCopyStorageState` in `storage-state.ts`; export `checkDevLogin` from the pictures entry for task 8.
- `apps/daemon/src/delivery/pass-copy.ts`: `preparePassCopy`'s app step uses `PassApps.ensure` (the teardown is
  pinned at the open's write, task 3, or by the setup, task 8; this card pins nothing).
- `apps/daemon/src/daemon/start.ts` wiring; `preview/AGENTS.md`, `sandbox/AGENTS.md`.

**Implements:** `freePort` (moved and exported), `withAppEnv`, `GateRunInput.appPort`, `PassAppUp`,
`PassApps`, `PassAppsDeps`, `createPassApps`, `forgetCopyStorageState`. **Calls:** `inferServeCommand`, `webPackageOf` (task 6), `runCopyApp`, `preview-ledger.ts`,
`restart-budget.ts`, `probe.ts`, `patchPassCopy`, `patchProject`.

**State-table rows:** C, G, I, H2, H3, H4; spec §10's served and started rows.

**What to build.**

- **No dev script** (spec §5.1 item 3): a project with an app address and nothing to run is `ready` with no app,
  and the start line says 10db couldn't tell how to run the app in a copy.
- **What runs** (spec §5.1): the copy app command (started), else the preview command when it names `PORT`, else
  the inferred command, saved to `previewCommand` with one Activity line, else a preview command run as it is with
  `PORT` set, else no app (`{ up: true, appUrl: null }`).
- **The port:** `freePort(passCopyFacts(...).appPort)`, written to `app_port` before the start. **The address:**
  `http://127.0.0.1:<port>` for a served app; the started command's printed address otherwise (refused when it
  is the daemon's or the project's own, as `copyAppAddress` refuses).
- **Healthy** (rows C, G): the first page route answers below 500 within 3 minutes, and with a dev login the
  signed-in load stays on it; the probe looks every 2 s. **A stack is seen** exactly as spec §5.1 says: a served
  app that answers 500 or lands on a sign-in, a compose service holding the web package (then no served try at
  all), or an `appStartCommand`; any of them answers `{ up: false, stack: true }`. Otherwise a failure is `stack: false`
  with a plain `problem` ("Ampsio's app didn't answer in 3 minutes"), `tried` (one line per command shape tried,
  in words: "Ran the Next dev server on its own"), and the masked last output lines as `tail`.
- **Running** (row I): the built ledger, the 3-in-10-minutes restart budget and the header notice, keyed by pass.
  After the copy's first `ready` (`everReady`), nothing here writes another copy state: a failure is only the
  header notice with Restart Preview.
  `restart` after a lane's `install_dependencies` in the copy (follow the event the dependencies module emits).
  `stop` at `retiring` (task 10), at a retry, at shutdown.
- **Restart of the daemon:** the ledger reaps; `ensure` runs again for each `ready` pass, keeping `app_port`
  when free; a changed `app_url` emits `pass.changed` (pictures abort as for a changed address).
- **Sandbox** (spec §7): `withAppEnv` sets `PORT` and `TENDB_APP_URL` last, dropping inherited ones; `PORT` stays
  off `SANDBOX_INHERITED_ENV_NAMES`. Loopback is the project's `sandboxLoopback` and nothing else; Docker stays the project's switch. `dotEnvReadable` gets the copy's `.env*` files that
  are tracked at the start commit (a `git ls-tree -r --name-only <start>` read through `Git`, added as
  `Git.trackedPaths` if no such read exists) and are in `checkoutSecrets`; for the copy app run the
  "only with Docker on" refusal (`gate-sandbox.ts:378-382`) is lifted. Update `sandbox/AGENTS.md`'s
  `dotEnvReadable` line.
- **The ask in place** (spec §7.1, rows H2-H4): before the app step or the setup, a project with
  `sandboxLoopback` off sets `needs_localhost` and stops. `POST /passes/:passId/copy/retry` from
  `needs_localhost` goes on from that step once the switch is on (409 while it is still off). For a pass the
  builder didn't start at the start page (`merged-open.ts`'s follow-on), raise one Inbox item per project
  (`pass-localhost:<project>`, a new `inbox/pass-localhost-card.ts`) whose one answer patches `sandboxLoopback`
  through `patchProject` and continues every pass of the project waiting there; Discard closes it.
- **The hold** (spec §5.1): the preview's hold for pictures outside a pass stays in Your folder at the project's
  app address; it now passes `appPort` = that address's port, so a rewritten preview command still serves there.

**Tests.**

1. `test/gate-sandbox.seatbelt.test.ts`, one case (macOS job): a copy app run with `appPort` in a repository
   with a tracked `.env` and an untracked `.env.local`, once with the project's loopback on and once off. On: it
   binds `127.0.0.1:<port>` and answers, sees `PORT` (not an ambient `PORT` set on the daemon), reads the
   tracked `.env` and is refused the untracked one. Off: it can't bind. `Value: protects=a copy app gets the
   project's switches and no secret; fails_when=a run gains loopback the project hasn't turned on, or PORT or the
   env-file rule regress; why_new=sandboxes; no_claim=Docker`.

**Spec:** §5.1, §5.4, §7, §10.

**Done when** the Seatbelt case is green after red on the Mac, related preview and sandbox tests pass, and in the
dev window a pass on 10db itself opens with the copy's UI answering on its own port.
