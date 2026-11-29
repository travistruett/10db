# Task 1: the door's launch, its folder and its protected reads (settles unknown 9)

Read the index's Brief, "What R0 changed" and Global Constraints first. Size: Core (a sandbox). Track A, first.
Needs no other task. Runs beside task 2.

**The question (spec §10, unknown 9).** Can the gate runner sandbox the door: a process whose folder isn't a
project's, that listens on a Unix socket in that folder and connects to loopback ports? This card answers it with
a test against the kernel, then builds the door's launch on the answer.

**Files.**

- New: `apps/daemon/src/review-door/main.ts` (the entry: for now it listens on the socket and answers 401 to
  everything), `door-host.ts`, `door-launch.ts`, `index.ts`, `AGENTS.md`.
- `apps/daemon/scripts/build.ts`: bundle `review-door.mjs` beside `daemon.mjs` (`srt.mjs` is the precedent: it is
  in the list of outputs removed first and built by its own esbuild call). `apps/daemon/test/bundle.test.ts`
  already checks the bundle starts; extend it only if it lists outputs.
- `apps/daemon/src/paths.ts`: `resolveReviewDoor()`, as `resolveSandboxRuntime` finds `srt.mjs`: the bundle's own
  copy, or `src/review-door/main.ts` from source.
- `apps/daemon/src/sandbox/protected-reads.ts`: `homeProtectedReads` gains `~/.10db/review-door`,
  `~/.10db/review-tunnel` and `~/.cloudflared`.
- `apps/daemon/src/sandbox/gate-sandbox.ts`, only if the answer needs it: one optional `GateRunInput` field for
  the Unix sockets a run may bind (today `allowUnixSockets` is the run's temp dir and Docker's sockets,
  `profile.ts`).
- New: `apps/daemon/test/review-road.seatbelt.test.ts`; `.github/workflows/ci.yml` (the macOS job's `vitest run`
  line names each Seatbelt file: add this one).

**Implements** (quoted at the end): `DoorHost`, `createDoorHost`, and the stdin and stdout lines.

**What to build.**

- **The folder.** `~/.10db/review-door/`, mode 0700, made by the door host; the socket is `door.sock`, 0600. The
  data dir (`~/Library/Application Support/10db`) is too long and has a space, which is why the spec puts it
  here. The folder is an option of the host (`dir`), so a test passes a short temp dir. A socket left by a dead
  door is removed before the bind; a live one (a connect succeeds) is an error.
- **The launch.** Try the gate runner first: `createGateSandbox(...).forRun` with the door's folder as
  `project.repoPath`, `sandboxLoopback: true`, `rules: []`, `checkouts: []`, an empty env and the command
  `node <review-door.mjs>`. It must be able to: read its own bundle and node; bind `door.sock`; connect to a
  loopback port; write nothing outside its folder and the run's temp dir; read no file outside them and the
  system reads.
  - **If it works:** `door-launch.ts` exports that as the production `DoorLaunch`.
  - **If it doesn't within about 90 minutes of trying:** the door runs as a plain child (spec §2.4 allows it).
    Write what blocked it in `review-door/AGENTS.md`; task 8 puts it in `docs/security.md`. Don't write a
    Seatbelt profile for the door here: a raw profile for it is a follow-up, proposed in your report.
- **The host** (`door-host.ts`). Spawns the launch, writes the key line to stdin, keeps a pid record in
  `ledgerDir` (pid and start time, as `pictures/browser-ledger.ts` tells a process it started from one that took
  its pid) and ends a recorded process that is still alive before starting. `setTable` writes
  `table.json` by rename in the folder, writes the reload line and resolves when the door prints that version;
  it rejects after 5 s. `stop` sends SIGTERM, then SIGKILL after 3 s. The door exiting on its own is reported
  to a listener; restarting it is task 5's supervisor.
- **Lines** are JSON, one per line, parsed with zod on both sides; an unreadable line is dropped and counted.

**State-table rows:** "The road": the first hold (the door half), the daemon starts and a recorded pid is alive.

**Tests.** One file, `review-road.seatbelt.test.ts`, `describe.skipIf(!SEATBELT)` as
`gate-sandbox.seatbelt.test.ts` is. One case here (task 5 adds its own): **the door under the launch binds its
socket, reaches a loopback listener the test started, and can't read a file the test wrote outside its folder.**
If the answer is "plain child", the case is dropped and the file is left for task 5 to create; say so in the
report. Value card: `why_new=the sandboxes`.

**Until this lands,** nothing listens and nothing is wired into `start.ts` (task 7 does that).

**Report.** Unknown 9's answer in the first line after the model ID, with the command that showed it.

**Spec:** "2.4 The door" (the socket, what it holds, its last bullet); "10. Unknowns" row 9.

## Quoted from the index

The index is the source; these are copied from it word for word.

```ts
// door-host.ts: the daemon's side
export interface DoorHost {
  readonly socketPath: string;
  start(key: Buffer): Promise<void>; // the key goes to the door's stdin
  /** Writes the table by rename, tells the door, and resolves once the door reports that version. */
  setTable(table: DoorTable): Promise<void>;
  onMail(listener: () => void): () => void;
  stop(): Promise<void>;
}
export function createDoorHost(deps: {
  dir: string; launch: DoorLaunch; ledgerDir: string; logger: Logger;
}): DoorHost;
```

The door reads `{"kind":"key",…}` then `{"kind":"reload","version":n}` lines on stdin and writes
`{"kind":"table","version":n}` and `{"kind":"mail"}` lines on stdout.

`DoorTable` is task 4's schema. Until it lands, `table.ts` here holds `{ v, version, links: [] }` only, and task 4
widens it.
