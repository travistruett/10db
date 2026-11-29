# Task 3: the guest build and server; settles unknown 16's `next build`

Read the index's Brief and Global Constraints first. Size: Core (a sandbox, worktrees, child processes an
outside person drives). Track A, after tasks 1 and 2 are merged; runs beside task 4. About 380 lines.

**Files.**

- New, in `apps/daemon/src/review-preview/`: `guest-preview.ts` (the queue and the lifecycle), `guest-run.ts`
  (one command through the gate runner), `bind-check.ts` (the `lsof` parser and the check), `guest-ledger.ts`;
  `index.ts` and `AGENTS.md` (task 1 made them).
- `apps/daemon/src/daemon/start.ts`: make the `GuestPreview`; `resume()` after the stores are open; `stop()` at
  shutdown, before the tunnel.
- `apps/daemon/test/gate-sandbox.seatbelt.test.ts`: the guest's cases. New test:
  `apps/daemon/src/review-preview/bind-check.test.ts`.

**Implements** (quoted at the end): `GuestOutcome`, `GuestPreview`. **Calls:** `Git.addDetachedWorktree`,
`Git.removeWorktree`, `Git.deleteKeptRef`, `reviewRef` (task 1); task 2's store and project fields; the
unslotted `GateRunner` with `GateRunInput.rules` (`preview/preview.ts` is the precedent for a long-running
command, its ledger and its abort); `createNodeModulesTemplates` (`delivery/node-modules-template.ts`);
`restartsLeft` (`preview/restart-budget.ts`); `answers` (`preview/probe.ts`); `parseLoginUrl`
(`pictures/sign-in.ts`); `systemProcessTable` (`sandbox/process-table.ts`).

**What to build.**

- **`build`,** one at a time on the Mac (a promise chain; a second waits). Each step writes the generation's
  row first, so a restart goes on from it:
  1. Building. A detached worktree at `reviewSha`, at `<worktree root>/review/<link id>/<number>`; one left by
     an earlier try is removed first. Its `node_modules` come from the copy template, as a local copy's do.
  2. `guestBuildCommand` in the worktree: the project's rules (so its hosts), `guestDocker` for Docker, 20
     minutes at most. The commands and adapter used are the ones stored on the link's row at Create, not the
     project's now.
  3. A free loopback port. `guestStartCommand` with `rules: []`, loopback on, no timeout, its process group in
     the ledger. Its env: `TENDB_APP_URL=http://127.0.0.1:<port>`, `TENDB_GUEST_ID=<link id>`,
     `TENDB_REVIEW_GENERATION=<number>`, `TENDB_REVIEW_SHELL_ORIGIN=https://<label>.<domain>`.
  4. Healthy when the link's route answers below 500 within 60 s. With `framing: app`, an answer that carries
     `frame-ancestors 'none'` or `X-Frame-Options: DENY` fails with that reason.
  5. The bind check (below). Then `guestLoginCommand`, when set, as the start command runs: its output is read
     with `parseLoginUrl`; the daemon fetches that path on the guest's own port, following at most 5 redirects
     that stay on that origin, and keeps each `Set-Cookie` with any `Domain` attribute removed. Those are the
     generation's `cookies`. A sign-in that fails fails the build with its reason.
  6. The outcome: the port, `host` (`127.0.0.1:<port>`) and the cookies; or the reason and the output's last
     4 KB. A failure ends the server and removes the worktree; the ref stays until `end`.
- **While it serves.** An exit is restarted at most 3 times in 10 minutes, on a new port when the old one is
  taken; each restart signs in again and writes the row. Past the budget, `onLost`. The bind check runs every
  30 s on an injected clock.
- **The bind check** (`bind-check.ts`). `lsof -nP -iTCP -sTCP:LISTEN -a -p <pids>` over the server's process
  tree, parsed by a pure function (`sharing/lsof-holder.ts` reads one port's holder only, so this is a second
  parser). A listener on an address that isn't `127.0.0.1`, `[::1]` or `localhost` ends the run: "The guest
  server listened beyond this Mac." It covers processes 10db started, not a container's published port.
- **`end`.** Stop the server's group (SIGTERM, SIGKILL after 3 s); run `guestTeardownCommand` when set, 2
  minutes at most, its failure logged and passed over; remove the worktree; delete the review ref; mark the
  generation Ended. Each step is skipped when already done.
- **`resume`.** End every group the ledger names. For each generation whose row is Live on a link that hasn't
  ended: start its server again in its worktree (steps 3 to 5, no build) and write the row. A worktree that is
  gone makes it `onLost`. A generation Building at the stop is set Queued; task 5's job builds it again.
- **Unknown 16, `next build` in a worktree,** on the Next app task 1 measured: run its build as step 2 runs it
  (a detached worktree, the gate's sandbox, no `.env*`, the project's hosts). Record in
  `review-preview/AGENTS.md` what it needed: the output folder, a font or telemetry fetch the sandbox refused,
  the workspace root Next infers from a worktree, `.env.guest.example`. A need the sandbox can't meet is
  reported, with the command that shows it; it doesn't stop the card.

**State-table rows:** "A link's life": the build, start, health check or bind check fails; the guest server
exits; the bind check finds a socket beyond loopback; the daemon restarts (the server's half); a step of the
clean-up fails.

**Tests.**

- **`test/gate-sandbox.seatbelt.test.ts`,** extended with one test (macOS CI job): a guest start command, run
  as `guest-run.ts` runs it, can't connect to a host off the Mac, can't read the worktree's `.env`, and can
  connect to a loopback listener. Value card: `why_new=sandboxes`; `no_claim`: Docker on.
- **`review-preview/bind-check.test.ts`,** pure, one table: `lsof` lines for `127.0.0.1`, `[::1]`, `*`, a LAN
  address and an IPv6 wildcard; only the first two pass. Value card: `why_new=sandboxes (a parser)`;
  `no_claim`: that the check runs every 30 s.
- The build's lifecycle is exercised by task 5's links test with a stand-in guest command. No other test.

**Until this lands,** no guest command runs.

**Spec:** "2.5 The daemon's modules" (`review-preview/`); "3.4 The preview adapter"; "3.5 Rebuild and
generations" (Budget; Promotion's health and bind checks; the Building, Live and Draining rows); "6. Trust and
limits" (Reading secrets; Writing to anything live; Loopback); "10. Unknowns" row 16; the old spec
(`2026-11-27-10db-review-links-design.md`) "5.4 The guest build and server", as "Carried from the old spec"
overrides it.

## Quoted from the index

The index is the source; these are copied from it word for word.

```ts
// guest-preview.ts
export type GuestOutcome =
  | { ok: true; port: number; host: string; cookies: readonly string[] }
  | { ok: false; reason: string; tail: string };
export interface GuestPreview {
  /** One build at a time on the Mac. Resolves once the server answers and passes the bind check, or fails. */
  build(input: { linkId: ReviewLinkId; generation: number; reviewSha: string }): Promise<GuestOutcome>;
  /** Stops the server, runs teardown, removes the worktree and the review ref. Safe to repeat. */
  end(linkId: ReviewLinkId, generation: number): Promise<void>;
  /** The server is gone past its restart budget, or bound beyond loopback. */
  onLost(listener: (linkId: ReviewLinkId, generation: number, why: string) => void): () => void;
  /** At the daemon's start: ends what the ledger names, then starts each Live generation's server again. */
  resume(): Promise<void>;
  stop(): Promise<void>;
}
```
