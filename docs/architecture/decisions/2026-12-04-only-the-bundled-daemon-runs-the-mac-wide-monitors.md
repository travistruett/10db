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
- Measured in a 10db lane on the builder's Mac, before and after this change, with a preload that logs every
  `ps` and `lsof` a Node process spawns (lsof's own forked twin is not counted):

  | Run                                      | Window  | `ps` before | `ps` after  | `lsof` before | `lsof` after |
  | ---------------------------------------- | ------- | ----------- | ----------- | ------------- | ------------ |
  | one e2e run (Playwright and daemon)      | 29-33 s | 0 (0/min)   | 1 (1.9/min) | 1 (2.1/min)   | 0 (0/min)    |
  | one idle dev daemon, `pnpm dev` switches | 240 s   | 0 (0/min)   | 0 (0/min)   | 0 (0/min)     | 0 (0/min)    |

  The e2e run's one `lsof` before was the leftover check's `lsof -d cwd -Fpcn` over every process on the Mac;
  after, the check runs one `ps` and an `lsof -p` only on the pids it picks. The leftover check runs once per
  run, so the count per run matters more than the per-minute rate of a short run. The lane's sandbox refuses
  `/bin/ps`, so the after run's check stopped there and its `lsof -p` (one, or none with no candidates) is
  missing from the count. The idle daemon had no project and its load stayed under the guard's threshold, so
  the load guard's lookup and the hand-made worktree look had nothing to do in either run; the change keeps
  them from starting at all in a daemon from source. CI runs on Linux, where the check reads `/proc`, so it
  cannot give these macOS numbers.

- Turned down: a flag only the e2e harness sets, which would leave every `pnpm dev` daemon monitoring.
- Turned down: finding left apps from the daemon's process ledgers (an e2e daemon runs unsandboxed and keeps
  none), or from the run's process tree alone (a left app's parent becomes launchd).
