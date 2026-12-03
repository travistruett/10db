# startup

The window's startup screen: what `DaemonProvider` shows until the daemon first answers. The 10db wordmark fills the
window (about 760 px at 1440 px wide, scaling with the window): "10" solid, "db" in cyan, a hairline outline that always shows, a stroke that traces
while 10db starts and fills on the first healthy answer, with one status line under it and a quiet Show Steps / Hide Steps
button that opens the boot list in place (the choice is kept in `localStorage`, `tendb.startup-steps-open`).
The mark never moves between states: what sits under it has a fixed room (`.below`), and a second status line,
Details, the steps or an error hang below it rather than re-centring the column.

- States (`StartupPhase`): starting (the status line names the daemon's latest step, "Starting 10db…" before it
  reports one); slow (after 30 s, since recovering interrupted work can take that long: "Taking longer than usual. 10db
  keeps trying."; the last attempt's error is in the steps, not on the status line); can't start (the shell says the daemon exited and won't come back by
  itself: the outline turns red and stands still, the reason and the log's last lines show, Try Again and Open Log);
  updating (the shell says this launch followed a self-update: "Installing the update…"); filled.
- The provider holds the filled mark for 600 ms only when the screen has been up for 400 ms or more, so a daemon that
  answers at once never flashes it; with reduced motion the app comes straight away.
- Steps (`startup-steps.ts`): "Window loaded", then what the shell reports (`startup_status`: "Daemon started" and the
  daemon's own steps from `<data dir>/boot-steps.jsonl`, written by `apps/daemon/src/daemon/boot-steps.ts` before
  its API is up), then the latest connection attempts. The last one carries the problem when the start is stuck. In a
  browser there is no shell, so only the window and attempt steps show.
- The shell's side (`src-tauri/src/startup_status.rs`, `supervisor.rs`): `startup_status`, `open_sidecar_log`
  and `retry_daemon_start`, each in `build.rs` and the main window's capability. An exit shows as "can't start" when
  the supervisor can't restart the daemon (schema mismatch, a refused setting, another daemon holds the folder) or a
  second daemon in a row ends before it comes up; one crash that the restart mends never shows. The report stays
  through the restarts that follow, until a daemon serves or Try Again is pressed, so the screen never falls back to
  Starting between failed attempts. Try Again clears it and starts a daemon at once: it cuts the supervisor's backoff
  or its wait on another daemon short, or starts the supervisor again when it gave up. An update's launch is
  told by `<data dir>/self-update/status.json` (a successful apply written in the last 10 minutes).
- Reduced motion (`prefers-reduced-motion`) stops the trace, leaves the outline drawn whole and fills at once; the status
  line, the colors and the steps still say every state.
- Provider parity: nothing here reads an account; every kind of account sees the same screen.
