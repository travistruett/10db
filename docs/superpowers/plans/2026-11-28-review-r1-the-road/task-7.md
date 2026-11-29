# Task 7: Connect This Mac, Test and Disconnect: the control client, the routes, the Settings card, the road test

Read the index's Brief, "What R0 changed" and Global Constraints first. Size: Core (three secrets in the Keychain,
routes only this Mac may call, a child process that reaches the internet). Track A, last: after tasks 3, 4 and 5
are merged. About 520 lines. R2a's plan is written when this card is merged.

**Files.**

- New, `apps/daemon/src/review-links/`: `control-client.ts`, `router-connection.ts`, `router-settings.ts`
  (the `review.*` `app_settings` keys: address, install, domain, tunnel hostname;
  `sharing/sharing-settings.ts` is the precedent), `index.ts`, `AGENTS.md`. R2a adds the link rows beside them.
- `apps/daemon/src/environment/keychain.ts`: the three account names. `apps/daemon/src/daemon/start.ts`: make
  the door host, the tunnel and the connection; stop them at shutdown, `cloudflared` first.
- `apps/daemon/src/api/app.ts`: `ApiDeps.reviewRouter?` (an interface declared there, as `SharingRoutes` is, so
  the desktop's `AppType` pulls in no daemon import) and the four routes. `screens/render-access.ts` and
  `dev-ui-access.ts`: classify `GET /review-router`.
- Desktop: new `apps/desktop/src/views/settings/review-links-card.tsx`; one line in
  `remote-access-section.tsx` (the Studio engine's tasks 5 and 10 edit that file on another branch: add the one
  line and nothing else); `views/settings/AGENTS.md`.
- `apps/desktop/e2e/network-hosts.spec.ts`. New: `apps/daemon/test/review-road.test.ts`,
  `apps/daemon/test/review-road.live.test.ts`; `apps/router/test/standin.ts` and `scripts/standin.ts` only for
  what the road test needs.

**Implements** (quoted at the end): `RouterConnection` and the four routes. **Calls:** the control API's first
four rows (read the table in the index); `DoorHost` (task 1); `Tunnel.hold` and `status` (task 5);
`outboundFetch`; `Keychain`.

**What to build.**

- **The control client.** One function a call. Every call goes through `outboundFetch` with a 10 s limit, sends
  and parses task 2's schemas, and turns anything else into a typed error (`RouterUnreachableError`,
  `RouterRefusedError` with the router's words). The address must be `https`, or `http` on a loopback host
  (`wrangler dev` on the builder's own Mac, and the stand-in). The token is read from the Keychain for each call
  and never cached.
- **Connect.** In this order, undoing on any failure (index, "The connection"): refuse when already connected;
  `POST /installs` with the setup key and the door's socket path; make the door key (32 random bytes); write the
  control token, the tunnel's token and the door key to the Keychain; `PUT /door-key`; save the settings. The
  setup key is never stored or logged. An answer whose install id or hostname doesn't match task 2's patterns is
  refused.
- **Test.** Takes a hold on the road, then calls `POST /check` with `password: true` until it is ok or 20 s have
  passed, waiting on the answer and not on a sleep, and lets go. It maps what it saw to one `ReviewRoadTestDto`:

  | Seen                                                   | Result                                                             |
  | ------------------------------------------------------ | ------------------------------------------------------------------ |
  | the call throws, or the router answers 5xx             | `router_unreachable`                                               |
  | 401                                                    | `unauthorized`: "Disconnect and connect again"                     |
  | Cloudflare's error 1102                                | `cpu_limit`: the password check ran over the free plan's CPU limit |
  | `ok: false` with a 502, a 530 or no answer, at 20 s    | `tunnel_down`, with the tunnel's state and refusal                 |
  | `ok: false` with the door's 401                        | `door_refused`: the door key at the router isn't this Mac's        |
  | `ok: true`                                             | ok; warnings: clock difference over 30 s, a wide token, a missing policy (named) |

- **Disconnect.** Stops the road, calls `DELETE /install`, removes the three Keychain items and the settings.
  When the router can't be reached it still clears the Mac and says the tunnel is left in Cloudflare.
- **The routes.** `GET /review-router` answers the status to any API principal. The three writes answer 403
  `macOnly` unless `c.var.principal.kind === 'this_mac'`, and 501 without the dependency. A `RouterRefusedError`
  is 409 with its message.
- **The card,** in Settings › Remote Access, titled **Review Links**. Not connected: one line on what a router
  is with a link to the setup guide (task 8 writes it; name it in words until then), **Router Address**,
  **Setup Key** (a password field), **Connect This Mac**. Connected: the address, the install, the tunnel's
  state, **Test** with its result and warnings in words, **Disconnect** (asks once). A 403 reads "Connect from
  the 10db window on the Mac that runs 10db." Use the section's own components (`SettingsCard`, the rows
  `sharing-section.tsx` uses); the layout is yours.

**State-table rows:** every row of "The connection"; "The road": the first hold, the last hold let go.

**Tests.**

- **`test/review-road.test.ts`,** the real pipeline, one test. It starts the stand-in router as a child process
  (`node apps/router/scripts/standin.ts`), the real door (plain launch, a short temp dir), the tunnel with an
  injected launch that runs an idle process (the stand-in router reaches the door's socket itself), and the
  connection over a `Keychain` held in memory. It checks, in one flow: a wrong setup key stores nothing; Connect
  then Test is ok and the Keychain holds exactly the three items; a door started with another key makes Test
  answer `door_refused`; Disconnect leaves no item and the router no install. Value card:
  `why_new=permissions and secrets`; `no_claim`: Seatbelt, the real `cloudflared`, Cloudflare.
- **`test/review-road.live.test.ts`,** the same flow as one shared function, against a deployed router: the
  pinned `cloudflared` under its real profile, the door under task 1's launch, a `Keychain` in memory so the
  builder's is untouched, and one more check, that an unsigned request to the tunnel's public name gets "This
  link has ended". It runs only with `TENDB_LIVE_REVIEW_ROUTER` and `TENDB_LIVE_REVIEW_SETUP_KEY` set, as
  `src/pictures/browser.live.test.ts` runs only with its variable, and is kept out of CI's projects the way
  that one is (`tests/repo/src/daemon-test-projects.test.ts`). Task 8 runs it; so does every pin bump.
- **e2e,** `network-hosts.spec.ts`, extended: Settings › Remote Access shows Review Links as not connected, and
  Connect This Mac with an address and a key shows the 403's words (the e2e's token is the dev UI's). The happy
  path can't run there: see the index's call 8.
- No unit test of the client or the card.

**Screenshots.** The card, not connected and refused, with the `screens` skill; list the paths in your report.

**Until this lands,** nothing starts the door or `cloudflared`, and no route exists.

**Spec:** "2.3 `cloudflared`" (Connect This Mac; the Keychain); "3.1 Share" (step 5's check and the Test
paragraph); "5. Revoke, retention and operations" (Rotation); "6. Trust and limits" (Reading secrets); "9. Tests
and docs" (the e2e bullet, as the index's call 8 changes it).

## Quoted from the index

The index is the source; these are copied from it word for word.

```ts
export interface RouterConnection {
  status(): ReviewRouterStatusDto;
  connect(body: ConnectReviewRouterBody): Promise<ReviewRouterStatusDto>; // RouterRefusedError → 409
  test(): Promise<ReviewRoadTestDto>;
  disconnect(): Promise<ReviewRouterStatusDto>;
}
```

Routes: `GET /review-router`; `POST /review-router/connect`, `POST /review-router/test`, `DELETE /review-router`
(the three answer 403 `macOnly` unless `c.var.principal.kind === 'this_mac'`, as `/sharing/connect` does).
Keychain accounts: `review-control-token`, `review-tunnel-token`, `review-door-key`.
