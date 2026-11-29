# Task 2: the review contracts, the `router` scope, the docs MCP server and the `apps/router` package

Read the index's Brief, "What R0 changed" and Global Constraints first. Size: Core (the parse of untrusted input);
the scope, the MCP server and the scaffold are Small. Track B, first. Runs beside task 1. Tasks 3, 4 and 7 wait
for it.

**Files.**

- New: `packages/contracts/src/review.ts`, `review.test.ts`; `src/index.ts` exports it; `src/ids.ts` if the
  branded label and install id are made the way the other IDs are; the generated files, by
  `pnpm --filter @10db/contracts generate`.
- The scope: `commitlint.config.js`; `AGENTS.md` (the scope list, and the layout table's new row, `apps/router`:
  "the review router: a Cloudflare Worker and a Durable Object per install"); `CONTRIBUTING.md` (its scope list;
  `tests/repo/src/governance.test.ts` requires each scope there in backticks); `.10db/pr-scopes.json`
  (`"router": ["apps/router"]`, required by the same test).
- The MCP server: `.mcp.json` and `.codex/config.toml`, the same server in both, named `cloudflare-docs`:
  Cloudflare's public documentation server, remote, no credential. Take its address from Cloudflare's own docs
  page for its MCP servers, not from memory. The API server (`cloudflare`) never goes in either file.
  `AGENTS.md`'s "MCP servers" section gets one sentence.
- New: `apps/router/package.json` (`@10db/router`, private), `tsconfig.json`, `wrangler.jsonc`, `vitest.config.ts`
  (its `setupFiles` starts with `tests/git-isolation.setup.ts`, as every project's does), `AGENTS.md` (required
  for every app, `tests/repo/src/agent-docs.test.ts`), `src/worker.ts` (a Worker that answers "This link has
  ended" to everything, so the package builds). Root `vitest.config.ts` (the projects list), `knip.json`,
  `eslint.config.js` if it names packages.

**Implements:** the index's "Contracts" block, whole; it is quoted at the end. The control API's and the shell's
bodies (the two tables in the index) are schemas in the same file, each a `z.strictObject` with `v`.

**What to build.**

- **`review.ts`.** Every schema in the index, with the type derived from it. Constants are `as const` objects.
  `doorSigningInput` is pure: the frame's fields in the declared order, joined by `\n`, with `path` as sent
  (path and query, no host). `parseDoorHeader` accepts only `v1,<digits>,<64 hex>`. No crypto here: the Worker
  signs with WebCrypto and the door checks with `node:crypto`, both over this string. The file imports nothing
  from Node, so a Worker bundles it.
- **Limits live in the schemas:** a note's text 1 to 4,000 characters, 8 notes a Send, a route 1 to 2,048, a pick
  as Pick on Page's selection (selector, text, tag, box, viewport; reuse `page-pick.ts`'s shapes, don't copy
  them). The 64 KB limit is on the request's bytes and is the Worker's and the daemon's to check.
- **The scaffold.** Dependencies of `apps/router`: `@10db/contracts` (workspace) and `zod` (the repo's version);
  dev dependencies `wrangler`, `miniflare`, `@cloudflare/workers-types`, `esbuild`, `typescript` and `vitest`
  (the last three at the repo's versions). The new ones are pinned exactly: the newest
  release whose whole install is older than a day (R0 ran `wrangler` 4.169.0 with `workerd` 1.20261127.1;
  `minimumReleaseAge` may refuse it tonight, so take the one before). `workerd` has an install script: add it to
  `allowBuilds` in `pnpm-workspace.yaml` with a one-line reason, or `strictDepBuilds` fails the install.
  `wrangler.jsonc` declares the Durable Object class `Install` with `new_sqlite_classes`, the variables the index
  lists, no route (task 8's deploy adds them), no Custom Domain, no `global_fetch_strictly_public` flag and a compatibility date of 2024-11-11 or later (index,
  Global Constraints). Scripts: `typecheck`, `lint`, `test`, as the other packages
  name them, so `make precheck` and `check-changed` pick the package up; run `make precheck` to prove it.
- `workerd` runs in both CI environments (R0, unknown 8), so the package's tests run in the shards with no change
  to `ci.yml`.

**State-table rows:** none.

**Tests.** One file, `packages/contracts/src/review.test.ts`, pure, a parser's rule table: a note over the text
limit and a Send of nine notes are refused; an unknown `v` is refused in a Send, a control body and a door
frame; `doorSigningInput` of one fixed frame equals one fixed string (the vector the Worker and the door must
agree on); `parseDoorHeader` refuses a missing part, a non-hex mac and a wrong version. Value card:
`why_new=pure rule tables and parsers`.

**Until this lands,** the `router` scope fails commitlint: this card's own commits use `feat:` and `docs:`
without a scope, or `contracts` and `repo`.

**Spec:** "8. Data and contracts" (the `review.ts` bullet; the picker's messages and the fence are R2b's);
"2.4 The door" (the signature); "3.2 Open, select and send" (the limits); "4.5 Statuses" (the list); "R0 and the
first unattended run" (the scope).

## Quoted from the index

The index is the source; these are copied from it word for word.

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

The control API's and the reviewer's side's bodies are the two tables under "The control API" and "The reviewer's
side" in the index; read those two tables there.
