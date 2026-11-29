# Task 4: the door's and the tunnel's hand-overs; the table's one writer

Read the index's Brief, "What R1's reviews handed over" and Global Constraints first. Size: Core (an
internet-facing check, a sandboxed child). Track B, after task 2 is merged (it has `DOOR_REFUSED_HEADER`); runs
beside task 3. About 200 lines.

**Files.**

- `apps/daemon/src/review-door/`: `requests.ts`, `forward.ts`, `limits.ts`, `table.ts`, `lines.ts`, `main.ts`,
  `door-host.ts`, `door.test.ts`, `AGENTS.md`.
- `apps/daemon/src/review-door/index.ts`: export the `DoorLink` type (task 3 adds `DoorCookies` there first;
  merge order 3 → 4).
- `apps/daemon/src/review-tunnel/`: `tunnel.ts`, `index.ts`, `AGENTS.md`.
- `apps/router/src/app-proxy.ts`, `apps/router/test/router.test.ts`, `apps/router/test/standin.ts` (only if the
  road test needs it).
- `apps/daemon/test/review-road.test.ts` and `review-road-flow.ts`.
- A decision record: the tunnel's supervisor is the one writer of the door's table. Name it in words elsewhere
  until its file exists.

**Implements** (quoted at the end): `DoorLink.quotaFrom`, the `used` line, `DoorHost.onUsed`, `Tunnel.serve`,
`refresh`, `onRunning` and `idle`. **Calls:** nothing new.

**What to build, the door.**

- **Its own refusals are marked.** Every 401 the door makes for a frame (a bad or stale signature, a label not
  in the table, another epoch, an expired link, an unknown generation) carries `DOOR_REFUSED_HEADER: 1`.
  `forward.ts` removes that header from every app answer, in any case.
- **The quota is counted by label, from `quotaFrom`.** `limits.ts` keys its count by label alone. It starts a
  label's count from zero when the table's `quotaFrom` for it differs from the one it counted under, and never
  because the amount or the epoch changed. What is left is `quotaBytesLeft` less the count.
- **It reports use.** A `used` line a label whose count changed, at most once every 10 s, and for every label
  before each `table` line. `door-host.ts` parses it and calls `onUsed`.
- **The four small fixes.** Drop any `Set-Cookie` whose name-value pair holds `__host-tendb-` in any case, a
  nameless `=__Host-tendb-review=x` included. Refuse (400) a `Content-Length` that isn't a safe non-negative
  integer. Keep `gzip` when the guest answers `Transfer-Encoding: gzip, chunked`. `main.ts`'s catch-all 502
  carries `Referrer-Policy` and `X-Robots-Tag`.

**What to build, the router.** In `app-proxy.ts`, a 401 from the tunnel is the door's only when it carries
`DOOR_REFUSED_HEADER`. Only then is the door key asked for again and the request sent a second time. An app's
own 401 is streamed as it is, with no Durable Object read and no second fetch. The header is removed from
anything the Worker answers.

**What to build, the tunnel.**

- **`serve` and `refresh`.** `startDoor` writes `{ v: 1, version, links: source(true) }` in place of the empty
  table; with no source, the empty one. `refresh()` goes on the supervisor's chain: with the door up it bumps
  the version, calls `source(false)`, and awaits `DoorHost.setTable`; with no door it resolves at once. A
  `refresh` that fails because the door went away resolves too: the next door start writes the links. A
  `setTable` that times out (the door kept its old table) stops the door, so its restart reads the source (`DoorHost.stop()` fires no `onExit`, so the tunnel sets the
  door down and schedules a step itself);
  `refresh` resolves once that table is reported. The tunnel keeps the only version counter.
  `review-road.live.test.ts`'s cache check hands its two links to `serve` and calls `refresh` instead of
  writing a table itself; every table a test builds gains `quotaFrom`.
- **`onRunning`** fires each time `cloudflared` reaches Running.
- **`idle()`** resolves once no hold is out and the chain has stopped `cloudflared` and the door. It closes
  nothing, unlike `stop()`: a later hold starts the road again. Disconnect awaits it for at most 10 s (task 5), then goes on.
- **`ensure()` runs one at a time:** `prepare()`'s `replaceRefused` waits for a hold's fetch, and a hold's fetch
  for `prepare()`, so neither removes a copy the other is installing.
- **A door exit during `cloudflared`'s start backs off.** A `realpath` of the socket that fails with `ENOENT`
  while the door is down is the door's exit, not a halt: the step ends and the door's backoff restarts both.
- **Raw fs errors are `TunnelError`** before they reach `refusal`, with the path left out of the words.

**State-table rows:** "A link's life": the door restarts. R1's "The road": Running, the door exits.

**Tests.** No new file.

- **`review-door/door.test.ts`,** extended with one test: an unsigned request's 401 carries the header and a
  stand-in app's 401 doesn't, even when the app sets the header itself; a table with a new epoch and the same
  `quotaFrom` leaves the count where it was, and a new `quotaFrom` starts it over; the `used` line names the
  bytes sent. Value card: `why_new=permissions (the door)`; `no_claim`: the four small fixes.
- **`apps/router/test/router.test.ts`,** extended with one case: an app's 401 through the proxy reaches the
  browser after one tunnel fetch and no door-key read; a door's 401 under a rotated key is retried once. Value
  card: `why_new=permissions (the router)`; `no_claim`: Cloudflare's own behaviour.
- **`test/review-road.test.ts`,** extended in its flow: with a source serving one link, the door is killed;
  after the restart a signed request for that link is forwarded again, with no call from the test. Value card:
  `why_new=recovery`; `no_claim`: the real `cloudflared`.

**Until this lands,** a door restart serves no link, and task 5 has no way to write a table.

**Spec:** "2.4 The door" (Enforces on the Mac; Fixed destinations only); "5. Revoke, retention and operations"
(Spending); `apps/daemon/src/review-door/AGENTS.md` and `review-tunnel/AGENTS.md` as built.

## Quoted from the index

The index is the source; these are copied from it word for word.

```ts
// review-door/table.ts: DoorLink gains
quotaFrom: string; // ISO time: the door counts a label's bytes from zero whenever this changes
// review-door/lines.ts: stdout gains {"kind":"used","label":…,"quotaFrom":…,"bytes":n}
// review-door/door-host.ts: DoorHost gains
onUsed(listener: (used: { label: ReviewLabel; quotaFrom: string; bytes: number }) => void): () => void;

// review-tunnel/tunnel.ts: Tunnel gains
/** Where the table's links come from. `doorStarted` is true for the first table of a door's run. */
serve(links: (doorStarted: boolean) => readonly DoorLink[]): void;
/** Writes the table from the source now. Resolves once the door reports it; at once when no door runs. */
refresh(): Promise<void>;
/** `cloudflared` reached Running. */
onRunning(listener: () => void): () => void;
/** Resolves once no hold is out and the door and `cloudflared` have stopped. Closes nothing. */
idle(): Promise<void>;
```

`DoorHost.setTable` stays, called only by the tunnel. The door answers its own refusals (a bad signature, an
unknown label, another epoch, an expired link, an unknown generation) with `DOOR_REFUSED_HEADER: 1`.
