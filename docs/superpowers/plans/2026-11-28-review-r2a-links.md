# Review loop R2a: links on the Mac (rows and routes, the review commit, the guest build, the mailbox)

Milestone R2a of `docs/superpowers/specs/2026-11-28-10db-review-loop-design.md`. Status: designed, not built. This
pull request holds the plan only. It builds on R1 as built (`2026-11-28-review-r1-the-road.md`).

**Sizes.** Core: all seven tasks (git and worktrees, a sandbox, permissions, untrusted input, recovery, a
migration). Seven cards in two tracks, about 1,500 lines before tests. One migration, generated last. No
`PROTOCOL_VERSION` change: contracts change by addition only.

## Brief

**What changes for the builder.** Nothing you can click: the Share dialog is R2b's. After R2a the Mac can make a
link through its API: it builds a page's work in a sandbox, serves it behind the door, checks the road, and
answers one URL that opens in a browser. A note sent from that link lands in a row on the Mac and reads
"Arrived" to the reviewer. A project gains guest settings (build, start, teardown and sign-in commands, Docker,
an adapter), set through the project's API until R2b draws them.

**What it buys.** Everything R2b's dialog and card need already runs and is checked: the commit a link shows,
the guest build, the link's whole life (create, expiry, revoke, a restart, Disconnect), and notes that are
pulled once and answered.

**What could go wrong, and how we'd know.**

- _The link shows something other than what Sign Off would land._ A git test builds the review commit's tree
  for each row of the spec's table in a real repository. Card 1 also builds it for real on 10db's own UI and one
  Next app, and stops track A with a report if the tree doesn't build where the folder does.
- _A revoked or expired link still serves._ The link leaves the door's table before Revoke answers, and at
  expiry by a timer on the Mac; the links test checks both through the real door.
- _A door restart leaves live links dead, or serving an old table._ The tunnel's supervisor is the table's one
  writer and writes the links at every door start; the road test restarts the door under a live link.
- _The guest server reaches off the Mac, reads `.env`, or listens beyond loopback._ The Seatbelt tests (macOS CI
  job) run a guest start command that tries each.
- _A lane or a 10db-run session makes a link._ The auth matrix's wiring test: a dev-UI, render or MCP session
  token gets no link route.
- _A note is applied twice, or lost._ A real-SQLite test pulls the same note twice and restarts between the
  write and the answer.
- _A guest build is too heavy to run twice on a laptop._ Card 1 measures it; the numbers set the disk floor.
- _The provisional migration (call 6) reaches your data._ It never runs against your data directory: the live
  check waits for the real one.

**Calls you might disagree with** (each with its cost if wrong). The first three are rulings already made.

1. **R1's rulings stand,** with the costs R1's brief states.
2. **Disconnect ends every link first,** after one mailbox pull. Cost: a note sent in the last moment is lost
   with the install.
3. **Tests never reach Cloudflare or GitHub.** Cost: the real road under a link is checked once by hand (card 7).
4. **The tunnel's supervisor is the door table's one writer.** R1 let anyone holding the door write a table;
   two writers would race on its version. Cost: `review-tunnel` learns what a link's table entry is.
5. **A link's byte quota is counted from a time, not an amount.** The table names when the count began
   (`quotaFrom`); the door counts by label, so a new epoch doesn't refill it, and reports use so a restart
   carries it. Cost: up to 10 s of bytes are uncounted across a door crash.
6. **The schema and a provisional migration land early on the integration branch;** the last card deletes that
   file and generates the real one after the final merge of `main`. Tests need the tables from card 2 on. Cost:
   a conflict in the migration journal whenever `main` adds a migration first, resolved by taking `main`'s. It
   yields to every other pull request: nobody waits on it.
7. **Create answers the URL at once,** with the link still Creating; the client shows it when the link is Ready.
   The secret is never stored. Cost: a daemon restart during the first build finishes a link whose URL only an
   open window still holds; otherwise it is revoked and shared again.
8. **A link the router never took leaves no row** (the spec had a Failed row). Create answers 502. Cost: none.
9. **R2a has no Rebuild, New Link, End All or End Session.** Rebuild needs R3's promotion and draining; the
   other three are thin routes R2b adds with the list that shows them. Until R3 a Failed link is cleaned up at
   once and keeps only its reason. Cost: a Failed or Broken link is shared again, not rebuilt.
10. **A link doesn't follow its page until R3.** It serves generation 1 until it ends.
11. **Guest settings have no page until R2b,** and are set through `PATCH /projects/:id`. A project that
    declares no adapter gets `framing: rewrite`: the door lets the shell frame it. Cost: an app that must
    refuse framing has to say `framing: app`.
12. **A frame that posts its own "asleep" message is left to R2b,** which defines every message the frame may
    send. Cost: an app can hide itself behind the asleep page, which harms only its own preview.
13. **R2a is about 1,500 lines, not 1,300:** the door and tunnel fixes R1's reviews handed over (about 200)
    weren't in the spec's count.

**Needed from you.** Nothing.

---

The rest is for agents.

## What R1's reviews handed over, and where each goes

| Item (`r2a-inputs.md`)                                         | Card                                    |
| -------------------------------------------------------------- | --------------------------------------- |
| A door restart writes an empty table; design the signal        | 4 (`Tunnel.serve`, `refresh`)           |
| `DoorTable` links carry `shellOrigin`, generations from 1, host-only cookies, a path `route` | 5 (the table's source) and 3 (cookies) |
| The door's own 401s look like the app's                        | 4 (`DOOR_REFUSED_HEADER`, door and router) |
| Expiry is checked only when a request starts                   | 5 (a table without the link at expiry)  |
| The byte quota is keyed by label and epoch                     | 4 (the door), 5 (the carried count)     |
| Live links hold the road permanently                           | 5 (one hold a live link)                |
| The frame check accepts an app's own `asleep`                  | none: call 12                           |
| Serialize `ensure()`; a door exit during `cloudflared`'s start backs off; raw fs errors become `TunnelError` | 4 |
| `Set-Cookie` pairs holding `__host-tendb-`; unsafe `Content-Length`; `gzip, chunked`; the catch-all 502's headers | 4 |
| Disconnect stops the road before `DELETE /install` | 4 (`Tunnel.idle`), 5 (Disconnect awaits it) |
| The loopback check and the fetch resolve the name separately | 5 (the client pins the address) |

## Handed to R2b and R3

Calls 7 to 10 change what the spec's "3.1 Share" and "3.6 Link states" say; the spec is amended with the
milestone that closes each.

- **R2b:** the Guest Preview settings page; New Link, End All and End Session; showing the URL once, when the
  link is Ready; the one notice a Broken link raises; the frame's own `asleep` message (call 12); an event for
  a link's changes, with `PROTOCOL_VERSION`.
- **R3:** Rebuild; a Failed link kept 24 hours for Rebuild; following the page, and "not following" when it
  leaves its pass.

## Global Constraints

- `.claude/rules/code-style.md` and `.claude/rules/testing.md`. A commit that adds a test carries its value card.
  Tests are only those a card lists.
- R1's Global Constraints stand where they apply: secrets only in the Keychain; no secret, cookie, password or
  note text in a log; every call off the Mac through `outboundFetch`; one set of schemas; the door imports only
  `node:*`, zod and `@10db/contracts`; no destination from a request; Cloudflare facts from the
  `cloudflare-docs` MCP server or R0's report.
- **Only card 2 edits `packages/db/src/schema.ts`,** and only card 7 generates the migration that reaches
  `main`. A later card that needs a column stops and says so. **The provisional migration never runs against
  the builder's data directory:** no daemon from this branch is started on it before card 7's step 3.
- **Only the builder's clients make or revoke a link** (spec V6): no MCP tool, builder-bridge tool or lane route.
  The routes pass `this_mac` and `device` and refuse every other principal.
- **The Mac believes its own rows.** A link's state, limits and expiry are never read from the router; a
  router's id is used only for equality, after its pattern is checked.
- **The link's secret and password are never stored or logged.** The Mac keeps the secret's SHA-256; the
  password goes to the router as a PBKDF2 hash and salt.
- **The guest commands run through the unslotted gate runner** (`preview/` is the precedent): `rules: []`, so
  no hosts, for start, teardown and sign-in; the project's rules, so its hosts, for the build; Docker by
  `guestDocker` alone; no `.env*` read; no secret-named variable.
- **A new GET route is classified in the same change** in `screens/render-access.ts` and `dev-ui-access.ts`. **A
  contracts change runs `pnpm --filter @10db/contracts generate`** and commits what it writes.
- **A decision a card will write is named in words,** never as a path, until its file exists.
- Module notes go in the nearest `AGENTS.md`, under its word budget. Test repositories turn git's maintenance
  off and pass an isolated `env`. No sleeps: clocks are injected.

## Provider parity

Links, the review commit, the guest build and the mailbox use no account and no model. They behave the same on
a Claude plan, Claude through Bedrock or an API key, and a ChatGPT/Codex plan. Nothing is lacking on any, so no
follow-up is owed.

**Restrictions Claude Code doesn't have, and why.** A lane or 10db-run session can't make or revoke a link: a
link sends a build of the builder's work out. A guest server has no hosts and no Docker by default: an outside
person drives it. Nothing else is restricted.

## Interfaces

### Contracts (card 2)

```ts
// packages/contracts/src/review.ts
/** On a refusal the door itself made (value `1`); the door removes it from an app's answer. */
export const DOOR_REFUSED_HEADER = 'x-10db-door-refused';
export const ReviewLinkState = { Creating: 'creating', Ready: 'ready', Failed: 'failed',
  Broken: 'broken', Ended: 'ended' } as const;
export const ReviewGenerationState = { Queued: 'queued', Building: 'building', Live: 'live',
  Draining: 'draining', Failed: 'failed', Ended: 'ended' } as const;
export const ReviewLinkMode = { Builder: 'builder', Triage: 'triage' } as const;
export const GuestAdapter: z.ZodType<…>; // { framing: 'app' | 'rewrite', picker: 'inject' | 'off',
//   serviceWorker: 'refuse' | 'allow', data: 'perGeneration' | 'shared' }; the spec's defaults
export const CreateReviewLinkBody = z.strictObject({ taskId: TaskId, route, name: z.string().min(1).max(80),
  stakeholderId: PersonId.nullable(), expiresInDays: z.int().min(1).max(7),
  password: z.string().min(8).max(200).nullable() });
export const ReviewLinkDto: z.ZodType<…>; // { id, projectId, passId, taskId, route, name, label, hostname,
//   state, failure: string | null, following, passwordSet, liveGeneration: number | null, createdAt,
//   expiresAt, endedAt: string | null, routerToldAt: string | null }
export const CreateReviewLinkAnswer: z.ZodType<…>; // { link: ReviewLinkDto, url }: the secret's one trip out

// packages/contracts/src/ids.ts
export const ReviewLinkId; // rl_…
export const ReviewGenerationId; // rg_…

// packages/contracts/src/entities.ts: ProjectDto and its patch gain
// guestBuildCommand, guestStartCommand, guestTeardownCommand, guestLoginCommand (ProjectCommand, nullable),
// guestDocker (boolean), guestBrowserHosts (string[]), guestAdapter (GuestAdapter)
```

### Rows (card 2; `packages/db/src/schema.ts`, `store/review-links.ts`)

The spec's "8. Data and contracts" tables `review_links`, `review_generations` and `review_notes`, whole, and
the `projects` guest columns. Beyond the spec: `review_links.failure`, `quota_from`, `bytes_used`, `bytes_run`;
`review_generations.host`, `cookies` (JSON), `worktree`; `review_notes.late`. `stakeholder_id` references
`people.id`. `pass_turns` is untouched (R4's).

### Git (card 1; `apps/daemon/src/git/git.ts`)

```ts
export interface KeepReviewInput {
  readonly repo: string;
  /** The pass's branch: its tip is the commit's parent and its base tree. HEAD may be anywhere. */
  readonly branch: string;
  /** `refs/10db/review/<link>/<generation>`: created by compare-and-swap from nothing, never moved. */
  readonly ref: string;
  /** Laid on the tip's tree in order: each of `paths` as commit `from` holds it, gone where it lacks it. */
  readonly layers: readonly { readonly from: string; readonly paths: readonly string[] }[];
  readonly message: string;
}
/** An unsigned commit, never pushed, under the repo lock, through a private index. A ref that exists is
 *  answered as it is. No file, index, HEAD or branch is touched. */
keepReview(input: KeepReviewInput): Promise<{ sha: string; base: string }>;
/** A worktree at `commit` with a detached HEAD, under 10db's worktree root, filled as `addWorktree` fills
 *  one (no checkout, no hook, no filter, pinned); removed by `removeWorktree`. */
addDetachedWorktree(input: {
  repo: string; path: string; commit: string; lockReason: string;
}): Promise<string>;
// git/worktree-list.ts: a third owner kind, a review link (`rl_…`)
export function reviewWorktreeLock(linkId: ReviewLinkId): string;
```

### The review commit and the guest (cards 1 and 3; `apps/daemon/src/review-preview/`)

```ts
// review-commit.ts
export type ReviewCommit =
  | { kind: 'commit'; sha: string; base: string; keptSha: string | null; throughTurn: PassTurnId | null }
  | { kind: 'waits'; hold: PassHoldDto } // a shared change it needs is held open in another page's turn
  | { kind: 'none'; reason: string }; // the page is out of its pass
export function makeReviewCommit(
  deps: PassWorkDeps, // it folds hand edits, under the project's delivery job key, as a sign-off does
  input: { linkId: ReviewLinkId; generation: number; taskId: TaskId },
): Promise<ReviewCommit>;
export const reviewRef: (linkId: ReviewLinkId, generation: number) => string;

// guest-preview.ts
export type GuestOutcome =
  | { ok: true; port: number; host: string; cookies: readonly string[] }
  | { ok: false; reason: string; tail: string };
export interface GuestPreview {
  /** One build at a time on the Mac. Resolves once the server answers and passes the bind check, or fails. */
  build(input: { linkId: ReviewLinkId; generation: number; reviewSha: string }): Promise<GuestOutcome>;
  /** Aborts a running build and waits for it, stops the server, runs teardown, removes the worktree and
   *  the review ref. Safe to repeat. */
  end(linkId: ReviewLinkId, generation: number): Promise<void>;
  /** The server is gone past its restart budget, or bound beyond loopback. */
  onLost(listener: (linkId: ReviewLinkId, generation: number, why: string) => void): () => void;
  /** At the daemon's start: ends what the ledger names, then starts each Live generation's server again. */
  resume(): Promise<void>;
  /** Aborts a running build and waits for it; ends every server. */
  stop(): Promise<void>;
}
/** Create's disk floor; card 3 sets it from card 1's numbers. */
export const GUEST_DISK_FLOOR_BYTES: number;
```

### The door and the road (card 4)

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

### Links and mail (cards 5 and 6; `apps/daemon/src/review-links/`)

```ts
// control-client.ts gains, one function a call (the R1 index's control API table, rows 5 to 7 and 9):
createLink, putLink, checkLink, mail, ackMail

// links.ts
export interface ReviewLinks {
  /** Refusals are 409 and say which; a router that can't take it is 502 and leaves no row. */
  create(body: CreateReviewLinkBody): Promise<CreateReviewLinkAnswer>;
  list(projectId: ProjectId | null): ReviewLinkDto[];
  get(id: ReviewLinkId): ReviewLinkDto;
  /** Answers once the door reports a table without the link. */
  revoke(id: ReviewLinkId): Promise<ReviewLinkDto>;
  /** Disconnect's: every link that hasn't ended, ended on the Mac. */
  endAll(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
}
// door-links.ts: the tunnel's source; a link whose entry fails the door's schema is left out and made Broken
export function doorLinks(state: StateStore, now: Date, doorStarted: boolean): readonly DoorLink[];
// mailbox.ts
export interface Mailbox { pull(): Promise<void>; start(): void; stop(): void; }
```

Routes: `POST /review-links` (202), `GET /review-links?projectId=`, `GET /review-links/:id`,
`DELETE /review-links/:id`. All four answer 403 unless the principal is `this_mac` or `device`, and 501 without
the dependency. Both GETs are kept from the dev UI's and a render's tokens.

## State tables (design, not a test list)

**A link's life in R2a.** "Table" is the door's; "told" is `PUT /links/<label>`.

| State | Event | Then |
| --- | --- | --- |
| (none) | Create; a refusal (below) | 409 naming it; nothing sent or stored |
| (none) | Create while Disconnect runs | 409 "Busy", checked first and again inside the row's write |
| (none) | Create; `POST /links` fails | 502; no row |
| (none) | Create; the router answers a label | one write counts the links again (the cap of three) and stores the row Creating with generation 1 Queued; 202 with the URL; the job starts |
| (none) | the daemon dies between the router's answer and the write | no row names the router's link; nobody holds its secret, and it expires there |
| Creating | the review commit waits on another page's turn | still Queued; looked at again at each `pass.turn_ended` of that pass |
| Creating | the page left its pass before the commit | Failed, "the page is no longer in a pass" |
| Creating | the build, start, health check, sign-in or bind check fails; 20 minutes | generation Failed with the output's tail; Failed |
| Creating | healthy | a hold on the road; `refresh()`; told generation 1; then the road check |
| Creating | `PUT /links/<label>` fails after a healthy build | Failed, with the router's words |
| Creating | the road check fails for 20 s | Failed, with the tunnel's state |
| Creating | the road check answers | Ready |
| Creating | the daemon stops or restarts | a running build is aborted and waited for at the stop; at the start the generation is Queued again and the job runs from the row, removing a worktree left half-made first |
| Creating, a build running | Revoke, expiry or Disconnect | the build's command is aborted through the gate's signal and waited for; then as that event's row |
| any | Failed | the clean-up runs at once: out of the table (`refresh()`), the hold let go, `GuestPreview.end`, the router told `ended`. The row stays only to carry `failure`, holds nothing and doesn't count toward the three |
| Ready | the door restarts | the tunnel writes the links again from the source; nothing else changes |
| Ready | the guest server exits | restarted at most 3 times in 10 minutes; a new port goes to the table; past it, Broken |
| Ready | the bind check finds a socket beyond loopback, or can't read the sockets | the server is ended: Broken, with the reason |
| Ready | its table entry fails the door's schema | left out of the table: Broken, with the reason |
| any | Broken | out of the table and the hold let go; its worktree stays for R3's Rebuild; it counts toward the three |
| Ready | the page leaves its pass | nothing: no link follows until R3 |
| Ready | the daemon restarts | the ledger ends the old server; it starts again in its worktree (no build), signs in again, takes its hold, and the table is written |
| Creating, Ready, Broken | `expiresAt` passes (a timer on the Mac's clock) | as Revoke |
| Creating, Ready, Broken | Revoke | Ended in one write; `refresh()` (the door ends the link's streams), then the answer; then the hold is let go, the server stopped, teardown run, the worktree and ref removed, the router told `ended` |
| Failed | Revoke or expiry | Ended in one write; nothing else is left to do |
| not Ended, not Failed | the project is archived | refused, as anything running refuses it: "a review link is live" |
| Ended, Failed | the router can't be told | `router_told_at` stays null; tried again each minute, and at start. A 404 counts as told |
| Ended, Failed | a step of the clean-up fails or the daemon restarts in it | the tick runs `GuestPreview.end` again: each step is safe to repeat |
| any | Disconnect | Create is refused from here; the mailbox is pulled once; `endAll()` ends every link on the Mac and marks every row told; `Tunnel.idle()` is awaited; `DELETE /install`; `endAll()` once more |
| any | a second Revoke or expiry of the same link meanwhile | one at a time per link, in arrival order; an Ended link's Revoke answers the row |

**Create's refusals,** checked in this order: no router connected; the task isn't a page of an open pass; the
project has no `guestBuildCommand` or `guestStartCommand`, or lacks Allow loopback; the disk is under the floor
(card 3 sets it from card 1's numbers); three links are Creating, Ready or Broken already. The last is counted
again inside the write that stores the row.

**The mailbox pull.**

| State   | Event                                                        | Then                                                                 |
| ------- | ------------------------------------------------------------ | -------------------------------------------------------------------- |
| Idle    | the door's `mail` line, `onRunning`, 15 minutes, the start   | Pulling, when a router is connected and any link row exists          |
| Pulling | another trigger                                              | one more pull is owed; it runs when this one ends                    |
| Pulling | `GET /mail` fails                                            | Idle; the next trigger tries again                                   |
| Pulling | a note parses, its label is a row's, and it is under the limits | one `review_notes` row by the note's id in one write; `applied`    |
| Pulling | a note's id is a row already                                 | no write; `applied` again                                            |
| Pulling | a note's link has ended on the Mac                           | written with `late`; `applied`                                       |
| Pulling | a note fails its schema; no row has its label; over a limit  | nothing stored; `refused` with `malformed`, `unknown_link`, `over_limit` |
| Pulling | an entry whose id can't be read                              | counted in a log line, never answered                                |
| Pulling | the daemon dies after the write, before `POST /mail/ack`     | the next pull is offered the note again and answers `applied`        |
| Pulling | `POST /mail/ack` fails                                       | Idle; the same                                                       |
| Pulling | the batch held 400                                           | pulls again at once                                                  |
| Pulling | Disconnect                                                   | Disconnect waits for it, at most 10 s                                |

## Tracks and tasks

One integration branch, `feat/review-loop`. Each task is a worktree off it, merged back when its checks pass.

| Track | Order         | Notes                                                                       |
| ----- | ------------- | --------------------------------------------------------------------------- |
| A     | 1 → 3 → 5 → 7 | git, the guest, the links. Task 7 is last of all                            |
| B     | 2 → 4 → 6     | the rows, the door and the road, the mailbox                                |

- **In parallel:** 1 with 2; 3 with 4; 5 with 6.
- Task 3 starts once 1 and 2 are merged; task 4 once 2 is; task 5 once 3 and 4 are; task 6 once 4 is.
- Task 6 merges after task 5 when both are open: it adds to files task 5 makes.

**Files two tasks touch, and the order they merge in.**

| File                                                         | Tasks, in merge order | Note                                                    |
| ------------------------------------------------------------ | --------------------- | ------------------------------------------------------- |
| `packages/db/src/schema.ts`, `packages/db/drizzle/`          | 2 → 7                 | 2 writes the schema and a provisional migration; 7 replaces that file only |
| `packages/contracts/src/review.ts` and generated files       | 2 only                | every DTO above; a later task that needs a change regenerates after merging the branch |
| `apps/daemon/src/review-preview/` (`index.ts`, `AGENTS.md`)  | 1 → 3                 | 1 makes the module                                      |
| `apps/daemon/src/review-links/control-client.ts`, `index.ts`, `AGENTS.md` | 5 → 6    | 5 adds the link calls, 6 the two mail calls             |
| `apps/daemon/src/daemon/start.ts`                            | 3 → 5 → 6             | each adds its own wiring                                |
| `apps/daemon/src/review-links/router-connection.ts`          | 5 → 6                 | 5: `endAll` in Disconnect; 6: the pull before it        |
| `apps/daemon/test/review-road.test.ts`, `review-road-flow.ts`| 4 only                | 5 and 6 have their own files                            |
| `apps/daemon/test/gate-sandbox.seatbelt.test.ts`             | 3 only                | the guest's cases                                       |
| `apps/router/test/standin.ts`                                | 4 → 5                 | each only adds what its test needs                      |
| `apps/daemon/src/review-door/index.ts` | 3 → 4 | 3 adds `DoorCookies`; 4 exports the `DoorLink` type |
| `apps/daemon/src/preview/index.ts`, `pictures/index.ts` | 3 only | the exports it needs |

1. `task-1.md` (Core, git): the review commit and a detached worktree; settles unknown 11. About 250 lines.
2. `task-2.md` (Core, data): the contracts, the ids, the three tables and their store, the provisional
   migration. About 230 lines.
3. `task-3.md` (Core, sandbox): the guest build and server; settles unknown 16's `next build`. About 380 lines.
4. `task-4.md` (Core, an internet-facing check): the door's and the tunnel's hand-overs; the table's one writer.
   About 200 lines.
5. `task-5.md` (Core, permissions): links: create, the road check, revoke, expiry, restart, Disconnect; the
   routes. About 330 lines.
6. `task-6.md` (Core, recovery and untrusted input): the mailbox pull and its answers; retention. About 130 lines.
7. `task-7.md` (Core, a migration): the migration, generated last; the docs; the live check by hand.
