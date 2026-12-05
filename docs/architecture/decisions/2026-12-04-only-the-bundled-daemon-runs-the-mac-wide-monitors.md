# Only the bundled daemon runs the monitors that read the whole Mac

- **Date:** 2026-12-04
- **Amends:** decisions/2026-11-14-one-admission-gate-holds-lanes-on-load-disk-and-a-machine-cap.md (the entry
  point no longer turns the disk hold on for a run from source),
  decisions/2026-12-03-a-probe-file-notices-when-file-events-stall.md (a run from source probes nothing)

## Decision

- The load guard (with its `ps` and `lsof` lookup of what is busy), the free disk and memory holds, the
  file-event probe and the hand-made worktree look run only in a bundled daemon, the installed app's
  (`daemonOptionsFromEnv(env, bundled)`, `DaemonOptions.monitors`).
- `TENDB_MONITORS=on` runs them in a daemon from source; `off` keeps them from any daemon. The e2e web server
  sets `off`. With monitors on, `TENDB_DISK=off` and `TENDB_LOAD=off` narrow them as before.
- So a `pnpm dev`, dev-window, eval or live-acceptance daemon holds no new work for load, disk or memory.
- The file watcher, the removal of merged branches, the lane process ledgers and the stale-file sweeps stay on
  everywhere: lane containment and 10db's own cleanup need them.
- The e2e run's check for apps left running gives `lsof` only the pids `ps` says the run could have left: the
  ones naming the run's folder, this user's whose parent is launchd and that started after the run did, and
  their descendants (`apps/desktop/e2e/leftover-apps.ts`). Linux reads `/proc` and needs neither.

## Why

- The 2026-12-04 load audit: several lanes' e2e runs and dev daemons share one Mac, and each one that reads all
  of it multiplies the load. The builder saw eight `lsof` processes at once, from the leftover check.
- The installed app already watches the Mac for the builder; a second reader learns nothing more.
- Disk and memory holds go with the load guard because they too read the whole machine.
- Turned down: a flag only the e2e harness sets, which would leave every `pnpm dev` daemon monitoring.
- Turned down: finding left apps from the daemon's process ledgers (an e2e daemon runs unsandboxed and keeps
  none), or from the run's process tree alone (a left app's parent becomes launchd).
