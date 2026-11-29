# Task 5: the pinned `cloudflared`, its Seatbelt profile and its supervisor (settles unknowns 10 and 16)

Read the index's Brief, "What R0 changed" and Global Constraints first. Size: Core (a sandbox, a secret, a pinned
download). Track A, after task 1. Needs no contracts, so it runs beside tasks 2 and 3. Task 7 waits for it. About
280 lines.

**Files** (new, in `apps/daemon/src/review-tunnel/`): `cloudflared-pin.ts`, `profile.ts`, `edge.ts`, `tunnel.ts`,
`index.ts`, `AGENTS.md`. Also `apps/daemon/src/environment/keychain.ts` (the three account names, quoted at the end; task 7 uses
them), `apps/daemon/test/review-road.seatbelt.test.ts` (task 1 made it; add the cases below; if task 1 fell back
to a plain child and left no file, create it and add it to the macOS job's line in `.github/workflows/ci.yml`)
and one new decision file. Nothing in `start.ts`: task 7 wires it.

**Implements** (quoted at the end): `CLOUDFLARED_PIN`, `cloudflaredProfile`, `resolveEdge`, `Tunnel`,
`createTunnel`. **Calls:** `ensurePinned`, `downloadFile`, `extractWithTar`, `PinnedToolError`
(`environment/pinned-install.ts`); `Keychain.readAsync`; task 1's `DoorHost`.

**Unknown 16, settled.** `cloudflared` 2026.11.2. Both downloads were fetched and hashed for this plan, and their
SHA-256 match the digests GitHub's release API publishes:

| Platform       | SHA-256 (published)                                                | `sha512` for `PinnedRelease`                                                                          |
| -------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `darwin-arm64` | `f6d58eeec91ad1ec5fd1f7e4a587303772929b2625be5d24068033851c36ff55` | `sha512-tsU83O32aTiRcpQi95A+2cRwQyxg38+EwNRnY7afjQ8+huKE28am8ZxFP4ib8VbE1CpzQCSykIn9jZr8DQbBdQ==` |
| `darwin-amd64` | `6153d9ec629174882a3adbff2f7dc5a24b4f3bdd7ccc38eaa84fba26eb890311` | `sha512-Yfe5z35yZQgYdJBKZBAFGQZBKA1j2PlZ6TjtbO2+KLB2jfw9UVivmUUBNyGQToigPwcz2e4y9a4Uu6BUd1s8rw==` |

- The pin is the arm64 row: 10db runs on Apple Silicon only (`AGENT_PLATFORM`). `tarballUrl` is
  `https://github.com/cloudflare/cloudflared/releases/download/2026.11.2/cloudflared-darwin-arm64.tgz`; the
  archive holds one member, `cloudflared`, so `member: 'cloudflared'`, `strip: 0`, `executable: 'cloudflared'`,
  `tool: 'cloudflared'`, `label: 'cloudflared for review links'`. `PinnedRelease` has no SHA-256 field and gets
  none: the comment on the pin records the published SHA-256 of both platforms and that the `sha512` was taken
  from a download that matched it. Hash the download again yourself before you commit the pin.
- A pin bump is a pull request of its own whose live road check (task 7's live test) passed.

**The profile** (`profile.ts`). A raw Seatbelt profile run by `/usr/bin/sandbox-exec -f`, not
`LaneSandboxSettings`: srt's proxy can't carry the edge link. R0's proven text is
`~/Agents/scratch/10db/2026-11-28/run/review-r0b/lab/cf-named.sb`; start from it and narrow it:

- **Network, as proven:** `(allow network-outbound (remote ip "*:7844"))`, then
  `(deny network-outbound (remote ip "localhost:*"))` after every allow (the later rule wins; it also covers the
  Mac's own LAN address and v4-mapped loopback); the door's socket as the one
  `(remote unix-socket (literal …))`; `(allow network-inbound (local tcp "localhost:*"))` for the metrics
  listener; `network-bind`.
- **Narrowed from the lab's:** no `(allow file-read*)`. Reads are the system's (`SYSTEM_READS`,
  `sandbox/profile.ts`), the pinned copy's folder and the door's socket; nothing else under the home folder. No
  write but `/dev/null`. No mDNSResponder socket and no UDP inbound: the edge is given by address and the link
  is HTTP/2.
- The text is built from `doorSocket`, `executable` and, when unknown 10 picks the file, `tokenFile` (one more
  read) only. A path with a `"` or a newline is refused with a
  typed error before a profile is written.

**The run.** `cloudflared tunnel --no-autoupdate --metrics 127.0.0.1:0 --edge-ip-version 4 --edge <a>:7844
--edge <b>:7844 --protocol http2 run`, with an env of `HOME` (an empty folder under the data dir), `PATH` and the
token. R1 adds no way to name another `cloudflared`: the spec's `TENDB_CLOUDFLARED` is for R2b's e2e and comes
with it.

**The edge** (`edge.ts`). The daemon resolves `region1.v2.argotunnel.com` and `region2.v2.argotunnel.com`
itself (the injected `lookup`; `node:dns`, IPv4, by default), takes one address of each and **refuses any address
not on Cloudflare's published lists,** recorded as constants with the page's name ("Tunnel with firewall",
Cloudflare One docs, read 2026-11-28; don't look them up again, the docs MCP server may not be there yet):

- region1: `198.41.192.167`, `.67`, `.57`, `.107`, `.27`, `.7`, `.227`, `.47`, `.37`, `.77` (all `198.41.192.`).
- region2: `198.41.200.13`, `.193`, `.33`, `.233`, `.53`, `.63`, `.113`, `.73`, `.43`, `.23` (all `198.41.200.`).

A failed or refused lookup falls back to R0's two (`198.41.192.7`, `198.41.200.53`). Why the
check: port 7844 is open to any host, so a poisoned answer could otherwise aim the tunnel at the home network.

**Unknown 10: can a sandboxed lane read another process's environment?** In the Seatbelt test, start a process
with a marker variable, then run `ps -Eww -p <pid>` under the gate's sandbox (`createGateSandbox`).

- The marker is hidden: the token goes in the environment as `TUNNEL_TOKEN` (the spec's way).
- The marker shows: the token goes in a 0600 file in `~/.10db/review-tunnel/` (a protected read since task 1),
  passed with `--token-file`, written at start and removed at stop and at the daemon's start.

Build only the way the answer picks, and record the answer and the command in `review-tunnel/AGENTS.md`.

**The supervisor** (`tunnel.ts`). `hold()` counts. The first hold starts the door (`DoorHost.start`, with the door
key read from the Keychain), then `cloudflared`; the last one let go stops `cloudflared`, then the door. It
restarts `cloudflared` with backoff (1 s doubling to 60 s) and the door when it exits (stopping `cloudflared`
first). A pid record like the door's ends what a crashed daemon left. `status()` is the state and, when Refused,
`PinnedToolError`'s words. Running means the process is up; whether the edge took it is what Test asks, not
this module. Everything that leaves the process is injected with a production default: `launch` (`sandbox-exec` with the
profile), `ensure` (`ensurePinned` of the pin) and `lookup` (`node:dns`). The road test passes all three, so it
downloads nothing, resolves nothing and runs on Linux. `prepare()` runs `ensure` alone, for Connect. Let go of
while Fetching, Starting or in Backoff: the timer is cancelled, a started process ended, a download left to
finish and keep its copy.

**State-table rows:** every row of "The road".

**Tests.** Two cases in `review-road.seatbelt.test.ts`: **a process under `cloudflaredProfile` can't connect to
a loopback listener on 127.0.0.1, `::1` or port 7844, can't read a file in the home folder, and does reach the
door's socket** (the clients are `/usr/bin/nc` and `/usr/bin/curl`: node lives under the home folder, which the
profile can't read); and unknown 10's check, kept as a test only if the token rides in the environment (it then
guards that choice). Value card: `why_new=the sandboxes`. No unit test of the supervisor: the road test runs it.

**Decision to write** (named in words until its file exists): `cloudflared` runs under its own Seatbelt profile,
which leaves port 7844 open to any host. It records R0's findings (index, "What R0 changed", rows 1 to 3), the
builder's ruling to ship with the hole documented, that the sandbox and not the ingress is the boundary, and the
follow-up: a forwarder outside the sandbox that dials only Cloudflare's ranges.

**Run the real binary once, by hand, before you report.** Start the pinned `cloudflared` under the profile
with the run's arguments and a made-up token (`TUNNEL_TOKEN` of the right shape, or a token file). It should
reach the edge on 7844 and be refused there, which creates nothing at Cloudflare; a `operation not permitted`
in its log instead names an allow the narrowed profile lacks. Add only that allow, rerun the Seatbelt case, and
put the log's lines in your report. If the permission system denies the run, say so and leave it to task 8.

**Until this lands,** nothing runs `cloudflared`. If the narrowed profile turns out not to connect in task 8's
live check, task 8 adds the one allow the log names; it never restores `file-read*` or drops the loopback deny.

**Spec:** "2.3 `cloudflared`" (as amended by the index); "6. Trust and limits" ("What 'nothing listens' means
now"); "10. Unknowns" rows 10 and 16.

## Quoted from the index

The index is the source; these are copied from it word for word.

```ts
export const CLOUDFLARED_PIN: PinnedRelease; // cloudflared-pin.ts
/** The Seatbelt profile's text. */
export function cloudflaredProfile(input: {
  doorSocket: string; executable: string; tokenFile?: string;
}): string;
/** A name's IPv4 addresses. */
export type EdgeLookup = (host: string) => Promise<readonly string[]>;
/** Two edge addresses, one a region, checked against the published lists; R0's two when a lookup fails. */
export function resolveEdge(lookup: EdgeLookup): Promise<readonly [string, string]>;
export type TunnelLaunch = (run: {
  executable: string; args: readonly string[]; env: Readonly<Record<string, string>>; profile: string;
}) => ChildProcess;
export interface Tunnel {
  /** Runs the door and `cloudflared` while at least one hold is out; the returned function lets go. */
  hold(): () => void;
    status(): { state: ReviewTunnelState; refusal: string | null };
  /** Fetches and checks the pinned copy without starting it; Connect calls it. */
  prepare(): Promise<void>;
  stop(): Promise<void>;
}
export function createTunnel(deps: {
  dataDir: string; keychain: Keychain; door: DoorHost; logger: Logger;
    launch?: TunnelLaunch; // production default: /usr/bin/sandbox-exec with the profile
  ensure?: () => Promise<string>; // production default: ensurePinned(CLOUDFLARED_PIN)
  lookup?: EdgeLookup; // production default: node:dns, IPv4
}): Tunnel;
```

Keychain accounts, constants in `environment/keychain.ts` added by task 5: `review-control-token`,
`review-tunnel-token`, `review-door-key`. `DoorHost` (task 1) has `onExit`, which the supervisor listens to.

`ReviewTunnelState` is task 2's. If task 2 isn't merged when you start, declare the same six values locally and
swap to the import when you merge the branch.
