# apps/daemon/src/preview

- `preview/` (`decisions/2026-11-11-10db-runs-the-preview-while-a-pass-is-open.md`): `startPreview` runs a project's
  `previewCommand` while it has a live pass, through the unslotted gate runner (the gate's sandbox; no project id, so
  `autoDocker` never turns Docker on for it) with no timeout and an abort that kills its group; its tree goes in a
  process ledger (`preview-ledger.ts`), as the pictures browser's does, and a stop that waits past `stopWithinMs` for
  the command to exit ends that tree instead. It starts nothing when something answers at the app address already
  (`probe.ts`; any response, an https server with a certificate of its own included) or the project lacks Allow
  loopback (then a `preview_stopped` notice says so), restarts an exit while wanted at most 3 times in 10 minutes
  (`restart-budget.ts`), and keeps one header notice, `preview-server`: `preview_starting` until the app answers
  (looked at until it does, the deadline only changing the words), `preview_stopped` with the output's tail once it
  gave up, cleared once the builder's own server answers. A notice is cleared on the pass it was written on, so an
  ended pass keeps none. It follows `pass.opened`, `pass.changed` and `project.changed`; at start it clears the
  notice on every live pass and looks at each. A picture that finds nothing answering at a project with a preview
  command calls `onNoAnswer` (`lost`: starts the preview when none runs, says a running one that answered no longer
  does) instead of raising the "Nothing answers" notice. `POST /projects/:id/preview/restart` is Restart Preview.
  Shutdown stops it after the pictures.
- Worktree previews (`worktree-preview.ts`, `worktree-port.ts`,
  `decisions/2026-11-30-a-worktree-check-runs-the-preview-on-its-own-port.md`): `createWorktreePreviews().serve`
  runs the project's `previewCommand` in a lane's worktree for one `check_design`, through the same unslotted gate
  runner and ledger, on a free loopback port that is not the app address's, the daemon's or another worktree
  preview's. The command gets `export PORT=<port>` ahead of it, the app port's whole-number occurrences on its
  command line moved to the new one (`vite --port 5173`, `next -p 3000`), and `TENDB_APP_URL` at the new address.
  It waits up to 120 s for that address; a nonzero exit, or the deadline (saying the command can't take another
  port when the shared address started answering instead), answers why, which `check_design` passes to the lane.
  It needs Allow localhost. The check stops it in `finally`; the lane's session signal and shutdown stop it too.
- A hold (`hold(projectId, say)`): an on-demand picture keeps the preview up with no pass open for 5 minutes past the last ask (`holdMs`), then `reconcile` ends it unless a pass is open. `hold` waits for the app to answer, at most 60 s (`holdAnswerWithinMs`), and stops early when nothing runs to serve it. With no pass, what a header notice would say goes to the hold's `say` (a line on the plan's transcript) instead.
- Served command (`serve-command.ts` pure, `serve-inputs.ts` reads): `webPackageOf` picks the
  nearest package with a `dev`, the preview command's script or `start` for the page files (most files wins);
  `inferServeCommand` runs a single-command script through `<pm> <in-package flag> exec <cmd>` with its own port and
  host args replaced by the framework's table, and runs a chained or unreadable script by name with `PORT` alone
  (`namesPort: false`). `readServePackages` reads every `package.json` at the start commit through the
  `PackageJsonFields` schema; a file that doesn't parse counts as absent, and a copy's working tree is never read.
