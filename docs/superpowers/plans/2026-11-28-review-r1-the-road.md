# Review loop R1: the road (router, shell, tunnel, door, Connect This Mac)

Milestone R1 of `docs/superpowers/specs/2026-11-28-10db-review-loop-design.md`. Status: designed, not built. This
pull request holds the plan only. R0's results are in `~/Agents/notes/10db/2026-11-28-review-r0-report.md`
(outside the repo); what they change is under "What R0 changed" below.

**Sizes.** Core: tasks 1, 2, 3, 4, 5 and 7 (a sandbox, untrusted input, an internet-facing check, secrets in the
Keychain). Feature: tasks 6 and 8. Eight cards in two tracks, about 2,500 lines before tests. No migration and no
`PROTOCOL_VERSION` change: contracts change by addition only.

## Brief

**What changes for the builder.** Settings › Remote Access gains one card, **Review Links**: a router address, a
setup key, **Connect This Mac**, then **Test** and **Disconnect**. Nothing else is visible: no link can be made
until R2b. The review shell's four screens (sign-in, notes, new version, asleep) exist behind the router and reach
you as screenshots in the morning.

**What it buys.** The whole path a reviewer's browser will take, built and checked end to end before anything is
shared on it: Worker and Durable Object → `cloudflared`, sandboxed → the door, which takes only requests the
Worker signed. R2a puts links on it.

**What could go wrong, and how we'd know.**

- _One link is served another link's files from Cloudflare's cache._ Every link of a Mac is fetched under one
  tunnel name, so the Worker's fetch never uses the cache; task 8's live check fetches one cacheable path through
  two links and must get each link's own bytes.
- _The Worker's wildcard route and the tunnel's name._ Settled: R0 proved the fetch through the tunnel, and that
  no route may carve the tunnel's name out (a `t-*` pattern is refused, and a no-Worker route let an outside
  request reach the door). R1 has the one route; the live check runs it.
- _The tunnel reaches something on the Mac._ The Seatbelt test (macOS CI job) starts a listener on a loopback port
  and fails if a process under `cloudflared`'s profile connects to it.
- _The door forwards a request the Worker didn't sign._ The door's test sends unsigned, stale and wrongly signed
  requests at a real socket and fails if the stand-in app sees one.
- _A scanner makes Durable Objects, or a wrong secret costs a password hash._ The router's test under miniflare.
- _The Mac's Connect and the Worker disagree._ One road test runs the daemon's Connect and Test against the real
  Worker under miniflare and the real door; the live check repeats it on Cloudflare.

**Calls you might disagree with** (each with its cost if wrong). The first seven are rulings already made; the
rest are this plan's.

1. **`cloudflared` ships sandboxed, with port 7844 open to any host** (yours, tonight). Seatbelt can't name
   Cloudflare's edge, so a device on your network that listens on 7844 stays reachable to a tunnel someone
   repointed from Cloudflare's side. `docs/security.md` says so; a forwarder outside the sandbox that closes it
   is a follow-up.
2. **No WebSockets through the door at first.** `cloudflared` can't upgrade to a Unix socket. Cost: an app that
   needs one shows without it, and the shell says so.
3. **The router's 4 s timeout decides the asleep page.** Cost: a page slower than 4 s reads as asleep.
4. **The password check stays at 100,000 iterations on the free plan** (coordinator). Measured live it takes 17
   to 21 ms of CPU, about twice the 10 ms limit, and all 60 calls still answered. Cost: if Cloudflare starts
   holding the limit, a sign-in with a password fails until you move to the $5 plan; Test reports it. A link
   lasts at most 7 days, so a lower count later changes only new links. (R2b: a link now lasts up to 30 days.)
5. **Node speaks HTTP/1.1 only,** to `cloudflared` and to Cloudflare's API. Cost: none measured.
6. **The sandbox is the boundary, not the tunnel's configuration:** whoever can write the tunnel's ingress can
   repoint `cloudflared`, and only the profile stops it. Cost: a claim narrowed, nothing built.
7. **The shell's four screens get a plain, working look.** Cost: restyling 450 lines before R2b.
8. **The e2e the spec asked for can't run, so a daemon test replaces it.** In the e2e a Connect would really
   call out and write the login Keychain (the real one on a Mac, none on CI's Linux), and Linux has no Seatbelt.
   The e2e shows the card and a refusal made before anything is sent. Cost: the card's happy path is checked by
   one click-through after the deploy and by you, not in CI.
9. **Connect, Test and Disconnect work only in the 10db window on the Mac itself:** not a paired phone, not a
   laptop window onto a Studio, not the dev UI. Connecting hands a router the means to reach this Mac's previews.
   Cost: a Studio is connected at the Studio.
10. **An unsigned request to the tunnel's public name is answered by the Worker and never reaches the Mac.** The
    spec had the door refuse it. Cost: none; the door still refuses what reaches it.
11. **The picker's script tag is added by the door in R2b,** with the picker's browser build. R1's door does the
    framing headers and the service-worker refusal. Cost: none until R2b.
12. **R1 is about 2,500 lines, not 2,100:** the spec's count left out the contracts and the deploy script.

**Needed from you.** Nothing tonight: the Worker-upload permission R0 asked for is in place. In the morning: the
shell's screenshots, and the checks the spec already lists (the lid, real Safari, the narrow token).

---

The rest is for agents.

## What R0 changed (binding on every card)

| Spec said                                             | R1 builds                                                                                                  |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| §2.3: the profile's only hosts are Cloudflare's edge  | a raw `sandbox-exec` profile, not `LaneSandboxSettings`: any host on port 7844 allowed, then every `localhost` address denied (the later deny wins); the metrics listener's local inbound allowed |
| §2.3: QUIC or HTTP/2, names resolved by `cloudflared` | `--protocol http2 --edge-ip-version 4 --edge <ip>:7844` twice; the daemon resolves the edge outside the sandbox and checks each address against Cloudflare's published ranges |
| §2.3: an ingress written on the Mac as a second layer | none: the Cloudflare-side ingress replaces it. The router writes one rule, `unix:<door socket>`, then `http_status:404` |
| §2.4, §3.2: 4 WebSockets a link                       | none: the door answers an `Upgrade` with 501                                                               |
| §2.2: `style-src 'self'`                              | the shell's markup carries no `style=` attribute                                                           |
| §4.6: Cloudflare's no-connector error is fast         | only a clean stop is (530); a frozen connector hangs, so the Worker's 4 s limit is what shows the asleep page |
| §2.1: PBKDF2 at 100,000                               | kept: 17 to 21 ms of CPU live, over the 10 ms limit, tolerated today. Miniflare has no cap and no CPU limit, so no test catches either; Test reports error 1102 |
| §3.1: Test warns on a wide token                      | Test also says which account policy is missing (R0 item 11)                                                |
| §2.1: an unsigned request to `t-*` gets the door's refusal | the Worker answers it (call 10)                                                                       |

## Global Constraints

- `.claude/rules/code-style.md` and `.claude/rules/testing.md`. A commit that adds a test carries its value card.
  Tests are only those a card lists.
- **No migration, no table, no column.** The Mac's router settings are `app_settings` keys (`review.*`,
  `sharing/sharing-settings.ts` is the precedent). `PROTOCOL_VERSION` stays.
- **Secrets.** The control token, the tunnel's token and the door key live in the login Keychain (service `10db`)
  and nowhere else at rest. The door key reaches the door on stdin, never argv, env or a file. No secret, cookie,
  password or note text is logged on either side; a request is named by a random correlation id.
- **The Mac holds no Cloudflare API token.** Only task 8's deploy script reads one (Keychain service
  `cloudflare-review`, account `api-token`), and only to deploy.
- **Every daemon call off the Mac goes through `outboundFetch`** (`apps/daemon/src/outbound`). The door serves
  HTTP/1.1 with `node:http`.
- **One set of schemas.** The Worker, the door and the daemon parse with `packages/contracts/src/review.ts`. Each
  body, the door's signature and the shell's calls carry `v`; an unknown `v` is refused.
- **The door imports only `node:*`, zod and `@10db/contracts`:** no daemon module, no database, no token for the
  daemon. It never calls the daemon; it writes lines to stdout.
- **No destination from a request.** The door forwards only to a port its table names. The Worker fetches only
  `https://t-<install>.<domain>`.
- **New packages are pinned exactly, in `apps/router` only,** the newest release older than a day
  (`minimumReleaseAge` in `pnpm-workspace.yaml` refuses a younger one). The daemon gains no dependency.
- **Cloudflare facts come from the `cloudflare-docs` MCP server, Cloudflare's docs site when the server isn't
  there, or R0's report,** never from memory. Nothing is
  created on the real account before task 8.
- **The Worker has one route, `*.<domain>/*`,** never a Custom Domain, never `global_fetch_strictly_public`,
  and never a route that carves a name out: R0 found `t-*.<domain>/*` refused (400, code 10022) and an exact
  no-Worker route letting an outside request reach the door past the router. Its fetch of the tunnel's name, on
  its own zone, goes to the origin and skips its own route (Cloudflare's compatibility-flags page). The router's
  narrow token needs no Workers Routes permission.
- **The tunnel fetch never uses Cloudflare's cache:** `cache: 'no-store'` on every fetch of the tunnel's name,
  with a compatibility date of 2024-11-11 or later (before it the option throws). The label, epoch and generation
  ride in headers, outside any cache key.
- **A new GET route is classified in the same change** in `apps/daemon/src/screens/render-access.ts` and
  `dev-ui-access.ts`. **A contracts change runs `pnpm --filter @10db/contracts generate`** and commits what it
  writes.
- **A decision a card will write is named in words,** never as a path, until its file exists.
- Module notes go in the nearest `AGENTS.md`, under its word budget (`tests/repo/src/agent-docs.test.ts`).
- The `router` scope exists once task 2 is merged; until then use no scope.
- Labels are Title Case; a refusal says what to do next.

## Provider parity

The router, shell, tunnel, door and Connect use no account and no model. They behave the same on a Claude plan,
Claude through Bedrock or an API key, and a ChatGPT/Codex plan. Nothing is lacking on any, so no follow-up is
owed.

**Restrictions Claude Code doesn't have, and why.** Connect, Test and Disconnect refuse every principal but
`this_mac`: connecting sends data out. `~/.10db/review-door`, `~/.10db/review-tunnel` and `~/.cloudflared` become
protected reads: they hold or name secrets. Nothing else is restricted.

## Interfaces

### Contracts (`packages/contracts/src/review.ts`, task 2)

```ts
export const REVIEW_V = 1;
/** `<install, 8><link, 10><tag, 8>` in lowercase base32. */
export const ReviewLabel: z.ZodType<ReviewLabel>; // /^[a-z2-7]{26}$/, branded
export const ReviewInstallId: z.ZodType<ReviewInstallId>; // /^[a-z2-7]{8}$/, branded
/** The label and session of a signed request that is for no link (`hello`, `mail`). */
export const DOOR_NO_LINK = '-';
export const DOOR_HEADER = 'x-10db-door';
export const DOOR_SKEW_SECONDS = 60;
/** The frame's fields the request line doesn't carry, sent beside the signature. */
export const DOOR_FRAME_HEADERS = { label: 'x-10db-label', epoch: 'x-10db-epoch',
  generation: 'x-10db-generation', session: 'x-10db-session' } as const;
export const DoorFrame = z.strictObject({
  v: z.literal(REVIEW_V), time, method, label, epoch, path, generation, session,
});
/** The exact bytes both sides sign: the frame's fields in that order, one per line. */
export function doorSigningInput(frame: DoorFrame): string;
/** `v1,<unix seconds>,<hex hmac>`; null for anything else. */
export function parseDoorHeader(value: string): { time: number; mac: string } | null;
export function formatDoorHeader(time: number, mac: string): string;

export const ReviewNoteStatus = { Sent: 'sent', Received: 'received', Deciding: 'deciding',
  Working: 'working', Done: 'done', Declined: 'declined', Undelivered: 'undelivered' } as const;
export const ReviewNoteInput: z.ZodType<…>; // { route, pick: ReviewPick | null, text (1..4000) }
export const ReviewSend: z.ZodType<…>; // { v, sendId, notes (1..8), sentAt }; 64 KB is checked on the bytes
export const ReviewNote: z.ZodType<…>; // { v, id, label, sendId, generation, receivedAt, route, pick, text }
export const MailAnswer = { Applied: 'applied', Refused: 'refused' } as const;
export const MailRefusal = { Malformed: 'malformed', UnknownLink: 'unknown_link', OverLimit: 'over_limit' } as const;
```

The control bodies (below), the shell's bodies and the Mac's own DTOs are in the same file:

```ts
export const ReviewRouterState = { NotConnected: 'not_connected', Connected: 'connected' } as const;
export const ReviewTunnelState = { Stopped: 'stopped', Fetching: 'fetching', Starting: 'starting',
  Running: 'running', Backoff: 'backoff', Refused: 'refused' } as const;
export const ReviewRoadFailure = { RouterUnreachable: 'router_unreachable', Unauthorized: 'unauthorized',
  TunnelDown: 'tunnel_down', DoorRefused: 'door_refused', CpuLimit: 'cpu_limit' } as const;
export const ReviewRoadWarning = { ClockSkew: 'clock_skew', WideToken: 'wide_token',
  TokenPolicy: 'token_policy' } as const;
export const ConnectReviewRouterBody = z.strictObject({ address: z.url(), setupKey: z.string().min(1).max(200) });
export const ReviewRoadTestDto: z.ZodType<…>; // { ok, at, failure | null, clockSkewSeconds | null, warnings, missingPolicy | null }
export const ReviewRouterStatusDto: z.ZodType<…>; // { state, address, install, domain, tunnel, refusal | null, lastTest | null }
```

### The control API (`control.<domain>`, task 3 serves, task 7 calls)

JSON with `v`. `POST /installs` carries `Authorization: Bearer <setup key>`; every other call carries the control
token, `rc1.<install>.<tag>.<secret>`, whose tag is an HMAC of the install under the label key, checked before any
Durable Object is touched. The object compares the token's SHA-256 in constant time.

| Call                                  | Body → answer                                                                                             |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `POST /installs`                      | `{ v, doorSocket }` → `{ v, install, controlToken, domain, tunnel: { id, hostname, token } }`. Makes the tunnel, its one-rule ingress and its DNS name; undoes all three on a failure |
| `PUT /door-key`                       | `{ v, key }` (32 bytes, base64) → 204. Sets or rotates                                                    |
| `DELETE /install`                     | → 204. Deletes the tunnel, its DNS name and the object's storage                                          |
| `POST /check`                         | `{ v, password: boolean }` → `{ v, ok, status, routerTime, doorTime, token: { tunnels, dns, wide } }`. One signed `GET /__10db/hello` through the tunnel, 4 s; with `password`, one PBKDF2 at 100,000 first |
| `POST /links`                         | `{ v, secretHash, password: { hash, salt } \| null, expiresAt, names: { builder, reviewer } }` → `{ v, label, hostname }` |
| `PUT /links/<label>`                  | `{ v, generation?, epoch?, secretHash?, expiresAt?, ended? }` → 204                                        |
| `POST /links/<label>/check`           | as `/check`, signed for that label                                                                        |
| `GET /links/<label>/sessions`, `DELETE /links/<label>/sessions/<id>` | the link's sessions; End Session                                              |
| `GET /mail`, `POST /mail/ack`         | `{ v, notes: ReviewNote[] }`; `{ v, answers: [{ id, answer, reason? }] }` → 204                            |
| `PUT /notes/<id>/status`              | `{ v, status, version?, reply? }` → 204                                                                   |

R1's daemon calls only the first four. The rest are built and tested in the router and first called in R2a and R3.

### The reviewer's side (task 3 serves, task 6 calls)

| Host                 | Call                                   | Does                                                                                |
| -------------------- | -------------------------------------- | ----------------------------------------------------------------------------------- |
| `<label>.<domain>`   | `GET /`, `/shell.js`, `/shell.css`     | the shell, with §2.2's policy                                                       |
|                      | `POST /__10db/enter`                   | `{ v, secret, password? }` → `{ v, ticket, state }` and `__Host-tendb-review`; 401 `password_required` or `wrong_password` (with `Retry-After`); 410 ended |
|                      | `GET /__10db/state`                    | `{ v, generation, names, notes: [{ id, text, status, version?, reply? }], ended }`  |
|                      | `POST /__10db/notes`                   | a `ReviewSend` → `{ v, notes: [{ id, status }] }`                                   |
|                      | `POST /__10db/ticket`                  | `{ v }` → `{ v, ticket }`, one use, for the frame's `open`                          |
| `app-<label>.<domain>` | `GET /__10db/open?t=<ticket>`        | spends the ticket, forwards signed, adds `__Host-tendb-preview` to the door's redirect |
|                      | anything else                          | the session token checked with no storage read, signed, fetched with `cache: 'no-store'`, streamed; the asleep page after 4 s, a 502 or a 530. No `/__10db/*` path but `open` is forwarded (404) |
| `t-<install>.<domain>`, any other host | anything             | "This link has ended"; no Durable Object, no fetch                                  |

The three `POST`s need the shell's exact `Origin` and `Content-Type: application/json`. The session token is
`v1.<label>.<epoch>.<session>.<generation>.<expiry>.<hmac>`, 15 minutes, under the session key. The asleep page is
served on the app's host and tells the shell with `postMessage({ v, kind: 'asleep' })`.

**Worker bindings:** secrets `LABEL_KEY`, `SESSION_KEY`, `SETUP_KEY`, `CF_API_TOKEN`; variables `DOMAIN`,
`CF_ACCOUNT_ID`, `CF_ZONE_ID`, `CONTROL_HOST` (default `control.<DOMAIN>`), `PUBLIC_SCHEME` (default `https`) and
`PUBLIC_PORT` (default none), which every origin the Worker builds or checks uses; the stand-in sets the last
three to its loopback address, `http` and its port, with `DOMAIN=review.localhost` so the shell and the app stay
one site;
one SQLite-backed Durable Object class, `Install`, named by the install id.

### The door (`apps/daemon/src/review-door/`, tasks 1 and 4)

```ts
// table.ts: read from disk, so parsed with zod
export const DoorTable: z.ZodType<DoorTable>; // { v, version, links: DoorLink[] }
// DoorLink: { label, epoch, expiresAt, quotaBytesLeft, shellOrigin, adapter: { framing, serviceWorker },
//             generations: [{ number, state: 'live' | 'draining', port, host, route, cookies: string[] }] }

// door-host.ts: the daemon's side
export interface DoorHost {
  readonly socketPath: string;
  start(key: Buffer): Promise<void>; // the key goes to the door's stdin
  /** Writes the table by rename, tells the door, and resolves once the door reports that version. */
  setTable(table: DoorTable): Promise<void>;
    onMail(listener: () => void): () => void;
  /** The door went away without `stop`. */
  onExit(listener: () => void): () => void;
  stop(): Promise<void>;
}
/** Starts the door's entry in its own process group; `dispose` removes what the launch made. */
export type DoorLaunch = (run: { entry: string; dir: string }) => Promise<{
  child: ChildProcess; dispose(): Promise<void>;
}>;
export function createDoorHost(deps: {
  dir: string; launch: DoorLaunch; ledgerDir: string; logger: Logger;
}): DoorHost;
```

The door exits when its stdin closes, so a daemon that dies takes it along. The host records and ends the
process group, not one pid: under the gate's sandbox the spawned pid is srt's host and the door is its
grandchild.

The door reads `{"kind":"key",…}` then `{"kind":"reload","version":n}` lines on stdin and writes
`{"kind":"table","version":n}` and `{"kind":"mail"}` lines on stdout. Signed paths of its own: `GET /__10db/hello`
(→ `{ v, now }`), `POST /__10db/mail`, `GET /__10db/open`. `mail` is refused unless it carries
`DOOR_NO_LINK`, epoch 0 and generation 0. `hello` takes `DOOR_NO_LINK` (the install's check) or a label in the
table at its epoch (a link's check). The Worker's 404 on the app's host keeps a reviewer's session from sending
either.

### The tunnel (`apps/daemon/src/review-tunnel/`, task 5)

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

### The Mac's connection (`apps/daemon/src/review-links/`, task 7)

```ts
export interface RouterConnection {
  status(): ReviewRouterStatusDto;
  connect(body: ConnectReviewRouterBody): Promise<ReviewRouterStatusDto>; // RouterRefusedError → 409
  test(): Promise<ReviewRoadTestDto>;
  disconnect(): Promise<ReviewRouterStatusDto>;
}
```

Routes: `GET /review-router` (kept from the dev UI's and a render's tokens, as `/sharing` is: it names the
router and the tunnel); `POST /review-router/connect`, `POST /review-router/test`, `DELETE /review-router` (the
three answer 403 `macOnly` unless `c.var.principal.kind === 'this_mac'`, as `/sharing/connect` does). Keychain
accounts, constants in `environment/keychain.ts` added by task 5: `review-control-token`, `review-tunnel-token`,
`review-door-key`.

## State tables (design, not a test list)

**The connection.**

| State         | Event                                              | Then                                                                                      |
| ------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Not connected | Connect; the router refuses the setup key          | 409 with the router's words; nothing stored                                               |
| Not connected | Connect; the address isn't `https` (or loopback `http`) | 400; nothing sent                                                                    |
| Not connected | Connect; the address is good                       | `cloudflared` is fetched and checked first, before anything is made at Cloudflare; then the install is made, the three secrets written, the door key sent, the settings saved: Connected |
| Not connected | a Keychain write or the door key's send fails      | `DELETE /install`, every item written is removed, the error is shown; Not connected       |
| Connected     | Connect                                            | 409 "Disconnect first"                                                                    |
| any           | Connect, Test or Disconnect while one of them runs | 409 "Busy": they run one at a time                                                        |
| Not connected | the daemon dies between `POST /installs` and the settings save | nothing is done at the next start: the Keychain is shared by every daemon on the Mac, so a start never reads or removes these items. The next Connect overwrites them; the tunnel left at Cloudflare is the guide's clean-up by hand |
| Not connected | the undo's `DELETE /install` fails too             | the Mac is cleared anyway; the error names the install left at the router                 |
| Connected     | Test                                               | holds the road, waits up to 20 s for one signed `hello`, lets go; the result is kept in memory |
| Connected     | Disconnect; the router answers                     | road stopped, Keychain items and settings removed: Not connected                          |
| Connected     | Disconnect; the router can't be reached            | the same on the Mac; the answer says the tunnel is still in Cloudflare and how to delete it |

**The road** (the door, then `cloudflared`; held by Test in R1 and by live links from R2a).

| State    | Event                                         | Then                                                                           |
| -------- | --------------------------------------------- | ------------------------------------------------------------------------------ |
| Stopped  | the first hold                                | the door starts and reports its table; `cloudflared` is fetched if missing, then started |
| Fetching | the download fails its checksum               | Refused, with `PinnedToolError`'s words; tried again only by the next Connect or Test |
| Running  | `cloudflared` exits                           | Backoff: 1 s, doubling to 60 s, while held                                      |
| Running  | the door exits                                | `cloudflared` is stopped, the door restarted, then `cloudflared`                |
| Running  | the last hold is let go                       | `cloudflared` gets SIGTERM, then the door; Stopped                              |
| Fetching, Starting, Backoff | the last hold is let go    | the backoff timer is cancelled and a started process ended; a download runs on and its copy is kept; Stopped |
| Stopped  | the door fails to start, or its table never reports | the hold's Test answers `tunnel_down` with the door's reason; nothing is retried until the next hold |
| Backoff  | the door exits                                | as Running: the door is restarted before `cloudflared` is tried again           |
| any      | the daemon starts and a recorded pid is alive | that process is ended before anything starts                                    |
| any      | the daemon stops                              | both are ended; the tunnel's token is in no file                                |

## Tracks and tasks

One integration branch, `feat/review-loop`. Each task is a worktree off it, merged back when its checks pass.

| Track | Order         | Notes                                                                                    |
| ----- | ------------- | ---------------------------------------------------------------------------------------- |
| A     | 1 → 5 → 4 → 7 | the Mac. Tasks 1 and 5 need no contracts, so they run while B builds task 2              |
| B     | 2 → 3 → 6 → 8 | Cloudflare. Task 8 is last of all: it needs every other task merged                      |

- **In parallel:** 1 with 2; 5 with 3; 4 with 3 or 6. Task 4 starts once task 2 is merged (it signs with the
  contracts). Task 7 starts once 3, 4 and 5 are merged (its road test runs all three). Task 6 starts once 3 is.
- A second implementer on track A may take task 4 as soon as task 2 is merged, beside task 5.
- **R2a's plan is written when task 7 is merged;** task 8 can run beside it.

**Files two tasks touch, and the order they merge in.**

| File                                                      | Tasks, in merge order | Note                                                       |
| --------------------------------------------------------- | --------------------- | ---------------------------------------------------------- |
| `apps/daemon/test/review-road.seatbelt.test.ts`, `ci.yml` | 1 → 5                 | task 1 makes the file and adds it to the macOS job; task 5 adds its cases |
| `apps/daemon/src/review-door/` (`main.ts`, `AGENTS.md`)   | 1 → 4                 | task 1 leaves a door that refuses everything               |
| `apps/router/src/worker.ts` and `src/shell/`              | 3 → 6                 | task 3 serves a placeholder shell from `src/shell/`; task 6 replaces those files only |
| `apps/router/test/standin.ts`, `scripts/standin.ts`       | 3 → 7                 | task 7 only adds what its road test needs                  |
| `apps/daemon/src/sandbox/protected-reads.ts`              | 1 only                | all three folders, so task 5 doesn't edit it               |
| `packages/contracts/src/review.ts` and generated files    | 2 only                | every DTO above is in task 2; a later task that needs a change regenerates after merging the branch |
| `apps/daemon/src/daemon/start.ts`, `api/app.ts`, `env.ts` | 7 only                |                                                            |
| `AGENTS.md` (root), `apps/daemon/AGENTS.md`               | 2, then 8             | task 2: the scope and the layout row; task 8: the prose    |

Outside this plan: `apps/desktop/src/views/settings/remote-access-section.tsx` is also edited by the Studio
engine's tasks 5 and 10 on another branch. Task 7 adds one line there and keeps its card in its own file.

1. `task-1.md` (Core): the door's launch, its folder and protected reads; settles unknown 9.
2. `task-2.md` (Core): `review.ts` in contracts; the `router` scope, the `cloudflare-docs` MCP server and the
   `apps/router` package.
3. `task-3.md` (Core): the Worker and the Durable Object, with the router's test under miniflare.
4. `task-4.md` (Core): the door: signatures, the table, fixed destinations, limits, the adapter's headers.
5. `task-5.md` (Core): the pinned `cloudflared`, its Seatbelt profile and its supervisor; settles unknowns 10
   and 16.
6. `task-6.md` (Feature): the review shell's four screens, and their screenshots.
7. `task-7.md` (Core): Connect This Mac, Test and Disconnect: the control client, the routes, the Settings card,
   the road test.
8. `task-8.md` (Feature): the deploy script, the setup guide, the docs, and the live road check.
