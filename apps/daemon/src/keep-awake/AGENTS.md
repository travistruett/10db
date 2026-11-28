# apps/daemon/src/keep-awake

- `keep-awake/` and `watcher/` follow lanes through `workstream.*` events, wired in `daemon/start.ts`.
- `reachable` (Stay Reachable on while sharing, `sharing/AGENTS.md`) holds `caffeinate` with no lane running, whatever
  the mode; `status().reachable` tells Settings › Keep-Awake why. Off, or with sharing off, the mode decides alone.
