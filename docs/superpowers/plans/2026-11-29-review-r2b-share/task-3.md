# Task 3: the kept address, the share check, New Link, End Sessions, Extend, End All

Read the index's Brief, Global Constraints and the state table "Share, from the dialog to Ready" first. Size:
Core (permissions; what ends a leaked link). Track A, after task 1; runs beside task 4. About 260 lines.

**Files.**

- `apps/daemon/src/review-links/`: `links.ts`, `link-secret.ts`, `control-client.ts` (only if `putLink` lacks
  a field `PutLinkBody` has), `index.ts`, `AGENTS.md`.
- `apps/daemon/src/api/app.ts` (the six routes; `ReviewLinkRoutes`, the shape the routes call, gains the six
  methods),
  `screens/render-access.ts`, `screens/dev-ui-access.ts`, `api/request-path.test.ts`'s table.
- `apps/daemon/src/outbound/fetch.ts`: the second `as unknown as Dispatcher` gets its validated-boundary
  comment, as the first has.
- Tests: `apps/daemon/test/review-links.test.ts`, and the API's principals test (below).

**Implements** (from the index, word for word):

```ts
export interface ReviewLinks { // gains
  shareCheck(taskId: TaskId): ShareCheckDto;
  url(id: ReviewLinkId): ReviewLinkUrlDto;
  newLink(id: ReviewLinkId): Promise<ReviewLinkDto>;
  endSessions(id: ReviewLinkId): Promise<ReviewLinkDto>;
  extend(id: ReviewLinkId): Promise<ReviewLinkDto>;
  revokeAll(): Promise<ReviewLinkDto[]>;
}
```

**Calls:** task 1's store (`setReviewLinkSecret`, `setReviewLinkEpoch`, `setReviewLinkExpiry`) and
`extendedExpiry`, `putLink` (`PutLinkBody`: `epoch`,
`secretHash`, `expiresAt`), `Tunnel.refresh()`, `Tunnel.onRunning`, `postNotice` (`../inbox`).

**What to build.**

- **The address is kept.** Create writes `url` with the row, in its one write (`NewReviewLink.url`, task 1). `url(id)` answers it; an Ended or Failed link is
  a 409. The address is logged nowhere, and `AGENTS.md`'s "never stored" line is rewritten.
- **`shareCheck`** runs Create's refusals, in Create's order, through one function both call, so the dialog
  and Create can't disagree. Each refusal has a `ShareRefusalCode` and one plain sentence; write them with the
  mock-up's Refused screen as the model ("This project can't share a page yet. 10db doesn't know how to build
  it for a reviewer yet."). `building` is the page's newest Creating link.
- **New Link, End Sessions, Extend** run one at a time per link, in the queue its ending steps use, and refuse
  an Ended or Failed link (409) and a running Disconnect (409 "Busy"). Each is: one write (New Link: a fresh
  secret from `link-secret.ts`, its hash, the new address, `epoch + 1`; End Sessions: `epoch + 1`; Extend:
  `extendedExpiry`, which is `max(expiresAt, min(now + 7 days, createdAt + 30 days))` and so never shortens a
  link; an expiry equal to the row's writes nothing, calls nothing and answers the link), then `refresh()` so the door serves the new table, then
  `putLink`. Extend also sets the expiry timer again. A `putLink` that fails marks the link owed in memory and
  throws `RouterUnreachableError` with the index's words; `RouterLinkGoneError` ends the link on the Mac.
- **What the router is owed.** At `start()`, at each `onRunning`, and each minute while a link is marked owed,
  every link that is Creating, Ready or Broken has `putLink` sent. Each resend runs inside that link's
  `serial(id)` queue and reads the row there (epoch, hash, expiry), so it never carries what a New Link
  queued behind it replaced. It is safe to repeat; a restart between the write and the PUT heals here.
- **`revokeAll`** runs R2a's `revoke` for each unended link in turn, collecting errors, and answers the rows.
  It is not `endAll`, which is Disconnect's and tells the router nothing. It notes when it began; Create
  checks, inside its row's write, for a `revokeAll` that began after Create did, and stores the row Ended at
  once, so End All can't miss a link whose Create sat between the router's answer and its write.
- **The event** is the store's (task 1). Check, don't publish: every write in `links.ts`, `door-links.ts` and
  `review-preview/guest-preview.ts` that changes a link or a generation goes through a store function that
  emits; move one that doesn't.
- **The Broken notice.** Where a link turns Broken: one `postNotice` on the project, key
  `review-link-broken:<link id>`, "The review link for <page> stopped: <reason>. Share it again." No card.
- **The routes,** each with `fromBuilder` first, and 501 without the dependency. `GET /review-share` and
  `GET /review-links/:id/url` are classified as kept from a render's and the dev UI's tokens.

**State-table rows:** every row of the Share table from "Building | New Link from the list" down.

**Tests.**

- **`test/review-links.test.ts`,** one new test on its harness (the stand-in router, the real door, a Node
  guest): a Ready link's address is read back; after New Link the kept address differs, the old secret's
  `enter` at the stand-in is refused and a request signed for the old epoch gets the door's 401; after End
  Sessions the address is the same and the old session's request is refused; Extend moves the expiry at the
  router, and Extend on a link made for 30 days leaves its expiry where it was; a New Link while the stand-in refuses `PUT` throws, the door already refuses the old epoch, and the
  next `onRunning` tells the router; `revokeAll` leaves a table with no link. Value card: `why_new=permissions
  (what ends a leaked link)`; `no_claim`: Cloudflare's own caches.
- **The API's principals,** one test: the six routes pass `this_mac` and a device and refuse a dev-UI, a
  render and an MCP session token. It extends the test that already holds a `/review-links` or
  `/review-router` 403 (`grep -rn 'builderOnly' apps/daemon`), or, when none does, `api/auth-matrix.test.ts`.
  Value card: `why_new=permissions (V6)`; `no_claim`: what each route does once let in.

**Spec:** "3.1 Share"; "3.6 Link states" (New Link, End All, End Session, as the index's call 2 reads them);
"5. Revoke, retention and operations"; "6. Trust and limits" (Sending data out); V6, V7.
