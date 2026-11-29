# Task 5: links: create, the road check, revoke, expiry, restart, Disconnect; the routes

Read the index's Brief, Global Constraints and the state table "A link's life in R2a" first. Size: Core
(permissions, sending data out, recovery). Track A, after tasks 3 and 4 are merged; runs beside task 6. About
330 lines.

**Files.**

- `apps/daemon/src/review-links/`: `control-client.ts` (three calls); new `links.ts`, `door-links.ts`,
  `link-secret.ts` (the secret, its hash, the password's hash); `router-connection.ts` (Disconnect); `index.ts`;
  `AGENTS.md`.
- `apps/daemon/src/api/app.ts`: `ApiDeps.reviewLinks?` (an interface declared there, as `ReviewRouterRoutes`
  is) and the four routes. `screens/render-access.ts`, `dev-ui-access.ts`: both GETs kept from both tokens,
  with a reason ("names a link's hostname and who it was shared with").
- `apps/daemon/src/daemon/start.ts`: make `ReviewLinks`; `tunnel.serve(...)`; `start()` after
  `GuestPreview.resume()`; `stop()` at shutdown. The project's removal path: end its links first.
- `apps/daemon/src/api/request-path.test.ts`. New test: `apps/daemon/test/review-links.test.ts`.
  `apps/router/test/standin.ts` only for what that test needs.

**Implements** (quoted at the end): `ReviewLinks`, `doorLinks`, the three client calls, the four routes.
**Calls:** `makeReviewCommit`, `GuestPreview`, `GUEST_DISK_FLOOR_BYTES` (tasks 1 and 3); task 2's store;
`Tunnel.hold`, `serve`, `refresh` and `DoorHost.onUsed` (task 4); `RouterConnection.status`; the control
API's `POST /links`, `PUT /links/<label>` and `POST /links/<label>/check` (the R1 index's table).

**What to build.**

- **The client calls.** `createLink`, `putLink`, `checkLink`, as the R1 client's calls are: `outboundFetch`, 10
  s, the contract's schemas, the same typed errors.
- **Create.** The refusals in the index's order, each a 409 that says what to do. Then: 32 random bytes are the
  secret (base64url in the URL's fragment), its SHA-256 goes to the router; a password is hashed with
  PBKDF2-SHA-256 at 100,000 iterations and a fresh 16-byte salt, as `apps/router/src/digests.ts` checks it;
  `POST /links` with the names (the builder's from the owner account, the reviewer's from `name`). The answer's
  label and hostname are checked against the contract's patterns and the install's own prefix. One write
  stores the link (Creating, the project's commands and adapter as they are now, `quota_from` now) and
  generation 1 (Queued). The answer is 202 with the row and `https://<label>.<domain>/#<secret>`. The secret
  and the password live only in that request.
- **The job,** one at a time per link, each step reading the row again so a restart or a Revoke between steps
  is seen: `makeReviewCommit` (a `waits` is looked at again when a pass turn settles; `none` fails the link);
  `GuestPreview.build`; one write makes the generation Live with its port, host and cookies and sets
  `live_generation`; a hold on the road, kept in a map by link; `tunnel.refresh()`;
  `putLink({ generation: 1 })`; then `checkLink` once a second for at most 20 s on the injected clock; Ready.
  Any failure follows the table's row: the link leaves the table before its server stops.
- **`doorLinks`,** the tunnel's source. One `DoorLink` for each link that is Creating with a Live generation,
  or Ready: `shellOrigin` is `https://<label>.<domain>` (the router address's scheme and port for a loopback
  router, as the Worker's `PUBLIC_SCHEME` and `PUBLIC_PORT` do); the adapter's `framing` and `serviceWorker`;
  the generation as the door's schema wants it (`state: 'live'`, `route` the link's, `cookies`). A link past
  `expiresAt` is never listed. The quota: `quotaBytesLeft` is 2 GB less `bytes_used`. With `doorStarted`, or
  when `quota_from` is before today's start (UTC), it first folds in one write: on a door start `bytes_used`
  gains `bytes_run`; on a new day `bytes_used` is 0; either way `bytes_run` is 0 and `quota_from` is now.
  `onUsed` sets `bytes_run` when the line's `quotaFrom` is the row's.
- **Revoke** (and expiry, and a project's removal). One write ends the link. `await tunnel.refresh()`, then
  answer. After the answer: let the hold go, `GuestPreview.end`, `putLink({ ended: true })`, mark the router
  told. A router that can't be reached leaves `router_told_at` null.
- **The tick,** every minute on the injected clock, and once at `start()`: end each link past `expiresAt`;
  call `refresh()` when a new day folded a quota; tell the router about each Ended link it hasn't been told
  of; run `GuestPreview.end` for an Ended link whose generation isn't Ended. Also a timer at the nearest
  `expiresAt`, so a link leaves the table within a second of expiring.
- **`start()`.** After `GuestPreview.resume()`: take a hold for each link with a Live generation, `refresh()`,
  and run the job again for each Creating link. `onLost` makes a Ready link Broken and a Creating one Failed,
  out of the table first.
- **Disconnect.** `router-connection.ts` takes `endLinks?: () => Promise<void>` and calls it before
  `DELETE /install`. `endAll` ends every link on the Mac as Revoke does but tells the router nothing, and
  marks each told. Connect is refused (409) while any link row is not Ended.
- **The routes.** As the index lists them. A `device` principal passes: a laptop window onto a Studio shares
  from there.

**State-table rows:** every row of "A link's life in R2a" but those tasks 1 and 3 handle, and "Create's
refusals".

**Tests.**

- **`test/review-links.test.ts`,** the real pipeline: `createTestEngine` with a pass and a page, the stand-in
  router as a child process, the real door, the tunnel with an idle process for `cloudflared`, a stand-in
  guest command (a small Node server), a stepped clock. Two tests.
  1. One flow: Create answers 202 and a URL; the link is Ready and a signed request through the stand-in
     reaches the guest server; killing the door and waiting for its restart serves the link again; Revoke
     answers only after a signed request is refused, and the stand-in router has the link ended; a second link
     expires when the clock passes `expiresAt` with no request made. Value card: `why_new=permissions and
     recovery`; `no_claim`: the real `cloudflared`, Cloudflare, a real guest build.
  2. Restart and Disconnect: a daemon stopped while generation 1 is Building finishes the link after the next
     start; a Ready link serves again after a restart; Disconnect with a Ready link leaves no hold, no guest
     process and no table entry. Value card: `why_new=recovery`; `no_claim`: a crash inside one write.
- **`src/api/request-path.test.ts`,** extended beside the review router's rows: a dev-UI token, a render token
  and an MCP session token get no link route (the four of them); the UI token and a device token pass the
  guard. No new file.
- No unit test of the client, `doorLinks` or the hashing.

**Until this lands,** no link exists and the door serves none.

**Spec:** "3.1 Share"; "3.6 Link states"; "5. Revoke, retention and operations" (Revoke); "6. Trust and
limits" (Sending data out); "1. Decisions" V6 and V7; "9. Tests and docs" (Permissions, the API).

## Quoted from the index

The index is the source; these are copied from it word for word.

```ts
// control-client.ts gains, one function a call (the R1 index's control API table, rows 5 to 9):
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
// door-links.ts: the tunnel's source
export function doorLinks(state: StateStore, now: Date, doorStarted: boolean): readonly DoorLink[];
```

`mail` and `ackMail` are task 6's.

Routes: `POST /review-links` (202), `GET /review-links?projectId=`, `GET /review-links/:id`,
`DELETE /review-links/:id`. All four answer 403 unless the principal is `this_mac` or `device`, and 501 without
the dependency. Both GETs are kept from the dev UI's and a render's tokens.

**Create's refusals,** checked in this order: no router connected; the task isn't a page of an open pass; the
project has no `guestBuildCommand` or `guestStartCommand`, or lacks Allow loopback; the disk is under the floor
(card 1 sets it); three links are Creating, Ready or Broken already.
