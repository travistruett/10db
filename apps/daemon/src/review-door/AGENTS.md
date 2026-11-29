# apps/daemon/src/review-door

The review door: the process `cloudflared` hands the Worker's requests to, on a Unix socket in its own
folder (spec "2.4 The door"). Built: its launch, its folder, the host and the line protocol. The door
answers 401 to every request until it checks signatures.

- `main.ts` is the door's entry, bundled as `review-door.mjs` beside `daemon.mjs` (`scripts/build.ts`) and
  found by `resolveReviewDoor()` in `paths.ts` (from source, `src/review-door/main.ts` under tsx). It, and
  every file it imports (`lines.ts`, `table.ts`), import only `node:*`, zod and `@10db/contracts`: no daemon
  module, no database, no daemon token. It never calls the daemon. It runs as `node <entry> <folder>`.
- Lines are JSON, one a line, parsed with zod on both sides (`lines.ts`); an unreadable one is dropped and
  counted. stdin: `{"kind":"key","key":<base64>}` once, then `{"kind":"reload","version":n}`. stdout:
  `{"kind":"table","version":n}` once the door serves table `n`, `{"kind":"mail"}`. The key reaches the
  door on stdin only, never argv, env or a file. The door binds its socket on the key line, and answers a
  reload only once it listens, so a reported table means a bound socket. It exits when stdin closes.
- The folder is `~/.10db/review-door/` (0700), or `<TENDB_DATA_DIR>/review-door` when that is set; the
  host takes it as `dir`, makes it at the first `start`, never at construction, and refuses a socket path
  over 100 bytes. `door.sock` is made 0600 (the door's umask). A socket left by a dead door is removed
  before a start; one a process still answers on is an error. The folder is a protected read of every
  other sandbox (`sandbox/protected-reads.ts`).
- `door-host.ts` (`createDoorHost`) spawns the launch in its own process group, writes the key line,
  records the group's id and its leader's `ps` start time in `<ledgerDir>/review-door.json`, and at a
  start ends a recorded group that is still the one it started (the leader has that start time, or is
  gone while the group lives on). Every signal goes to the group: under srt the spawned pid is srt's
  host and the door its grandchild. `setTable` writes `table.json` by rename, writes the reload line and
  waits up to 5 s for the door to report that version; `stop` sends SIGTERM, then SIGKILL after 3 s.
  The door's own exit goes to `onExit`; restarting it is the road's supervisor's.
- `door-launch.ts` (`gateDoorLaunch`) runs the door under the gate's sandbox (srt and Seatbelt), which
  settled spec unknown 9: `forRun` with the folder as the checkout, `sandboxLoopback`, no rules, no
  checkouts, an empty env and `GateRunInput.ownFolder`, which opens the folder past the protected read
  that names it, lets a socket be bound there and reads node and the door's program: the bundle's one
  file, or from source the entry's folder, its package's manifest, tsconfig and `node_modules`, the
  workspace's, and the contracts package, never the workspace root (a dev daemon's data dir is in it).
  The run reads no toolchain; outside the folder and its temp dir it reads only those and the system
  reads. `test/review-road.seatbelt.test.ts` holds it against the kernel, in the app's layout.
- Node's `headersTimeout` starts with a request's first byte, so `main.ts` also closes a socket that has
  sent no request 10 s after it connected; `connectionsCheckingInterval` is 1 s, so the limit holds to
  about a second, and a kept-alive socket with no next request closes after 5 s.
- The host reads the door's stdout and stderr in lines of at most 4 KB (`capped-lines.ts`), and warns
  about them at most once per 10 s per kind (`rate-limited-warn.ts`); the entry exports both for the
  tunnel. Each run has its own reported version and waiters, and a
  line from a run that is no longer the running one is ignored. `setTable` needs a version above the
  last one it gave that run.
