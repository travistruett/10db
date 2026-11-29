# Task 7: Connect This Mac, Test and Disconnect: the control client, the routes, the Settings card, the road test

Read the index's Brief, "What R0 changed" and Global Constraints first. Size: Core (three secrets in the Keychain,
routes only this Mac may call, a child process that reaches the internet). Track A, last: after tasks 3, 4 and 5
are merged. About 520 lines. R2a's plan is written when this card is merged.

**Files.**

- New, `apps/daemon/src/review-links/`: `control-client.ts`, `router-connection.ts`, `router-settings.ts`
  (the `review.*` `app_settings` keys: address, install, domain, tunnel hostname;
  `sharing/sharing-settings.ts` is the precedent), `index.ts`, `AGENTS.md`. R2a adds the link rows beside them.
- `apps/daemon/src/env.ts`: the live test's two variables, marked test only as `TENDB_LIVE_CLAUDE` is.
  `apps/daemon/src/daemon/start.ts` and `options-from-env.ts`: make
  the door host, the tunnel and the connection; stop them at shutdown, `cloudflared` first.
- `apps/daemon/src/api/app.ts`: `ApiDeps.reviewRouter?` (an interface declared there, as `SharingRoutes` is, so
  the desktop's `AppType` pulls in no daemon import) and the four routes. `screens/render-access.ts` and `dev-ui-access.ts`: `GET /review-router` is kept from both, with a reason, as
  `/sharing` is ("names the router and the tunnel's hostname").
- Desktop: new `apps/desktop/src/views/settings/review-links-card.tsx`; one line in
  `remote-access-section.tsx` (the Studio engine's tasks 5 and 10 edit that file on another branch: add the one
  line and nothing else); `views/settings/AGENTS.md`.
- `apps/desktop/e2e/stakeholder-questions.spec.ts` (it visits Settings › Remote Access; the spec names
  `network-hosts.spec.ts` by a slip). `apps/daemon/src/api/request-path.test.ts`. New: `apps/daemon/test/review-road.test.ts`,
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
  `Tunnel.prepare()` first, before anything is made at Cloudflare, so a failed download or checksum leaves
  nothing behind and the fetch isn't inside the first Test's 20 s; `POST /installs` with the setup key and the
  door's socket path; make the door key (32 random bytes); write the
  control token, the tunnel's token and the door key to the Keychain; `PUT /door-key`; save the settings. The
  setup key is never stored or logged. **Nothing is cleaned up at the daemon's start:** the three items are in
  the login Keychain under service `10db`, which every daemon on the Mac shares (the app, `pnpm dev`, the e2e),
  while the `review.*` settings are one data dir's, so a start that removed "items with no settings" would
  delete the installed app's secrets, and on CI's Linux the read would throw. A Connect that died half-way is
  healed by the next Connect, which overwrites the items. An answer whose install id or hostname doesn't match task 2's patterns is
  refused.
- **Connect, Test and Disconnect run one at a time;** a second answers 409 "Busy".
- **Test.** Takes a hold on the road, then calls `POST /check` until it is ok or 20 s have passed, and lets go.
  Only the first call sends `password: true`; a `cpu_limit` is reported only from that one. Between calls it
  waits 1 s on an injected clock (the production default is the real one), so a tunnel that fails fast (a 530 in
  100 ms) costs twenty probes, not two hundred. It maps what it saw to one `ReviewRoadTestDto`:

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
- **The routes.** `GET /review-router` answers the status to the window and a paired device, not to the dev UI's
  or a render's token. The three writes answer 403
  `macOnly` unless `c.var.principal.kind === 'this_mac'`, and 501 without the dependency. A `RouterRefusedError`
  is 409 with its message.
- **The card,** in Settings › Remote Access, titled **Review Links**. Not connected: one line on what a router
  is with a link to the setup guide (task 8 writes it; name it in words until then), **Router Address**,
  **Setup Key** (a password field), **Connect This Mac**. Connected: the address, the install, the tunnel's
  state, **Test** with its result and warnings in words, **Disconnect** (asks once). A 403 reads "Connect from the 10db window on the Mac that runs 10db." Use the section's own components (`SettingsCard`, the rows
  `sharing-section.tsx` uses); the layout is yours.

**State-table rows:** every row of "The connection"; "The road": the first hold, the last hold let go.

**Tests.**

- **`test/review-road.test.ts`,** the real pipeline, one test. It starts the stand-in router as a child process (`node apps/router/scripts/standin.ts`), the real door (plain
  launch as `process.execPath --import tsx`, a short temp dir), the tunnel with an injected `launch` that runs an idle process, an `ensure` that returns a path and a `lookup` that returns two
  listed addresses (so nothing is downloaded or resolved; the stand-in router reaches the door's socket itself),
  a clock the test steps, and the
  connection over a `Keychain` held in memory. It checks, in one flow: a wrong setup key stores nothing; Connect
  then Test is ok and the Keychain holds exactly the three items; a door started with another key makes Test
  answer `door_refused`; Disconnect leaves no item and the router no install. Value card:
  `why_new=permissions and secrets`; `no_claim`: Seatbelt, the real `cloudflared`, Cloudflare.
- **`test/review-road.live.test.ts`,** the same flow as one shared function, against a deployed router: the
  pinned `cloudflared` under its real profile, the door under task 1's launch, a `Keychain` in memory so the
  builder's is untouched, and two more checks. An unsigned request to the tunnel's public name gets "This link has ended". And **the
  cache:** it makes two links (`POST /links`), gives the door a table that sends each to its own stand-in app,
  enters each, and fetches `/cached.css` (served with `Cache-Control: public, max-age=3600`, different bytes an
  app) twice through each label: every answer is that link's own bytes and each app counts two requests. It is in the daemon's project like every test file (`tests/repo/src/daemon-test-projects.test.ts` requires it)
  and skips unless `TENDB_LIVE_REVIEW_ROUTER` and `TENDB_LIVE_REVIEW_SETUP_KEY` are set, read through `loadEnv`
  as `src/pictures/browser.live.test.ts` reads its variable. Task 8 runs it; so does every pin bump.
- **e2e,** `stakeholder-questions.spec.ts`, extended where it visits Remote Access: Review Links shows as not
  connected, and Connect This Mac with an `http://` address that isn't loopback shows the 400's words. That
  refusal is made before anything is sent or stored. **Never a Connect that could succeed:** the e2e's token is
  the window's own (`TENDB_DEV_UI_TOKEN` becomes `uiToken`), so it would call out and write the login Keychain.
- **`src/api/request-path.test.ts`,** extended beside `/sharing/connect`'s rows (about lines 240 to 249): a
  device token on the share listener gets 403 from each of the three writes. No new file.
- No unit test of the client or the card.

**Screenshots.** The card, not connected and refused, with the `screens` skill; list the paths in your report.
The connected card is first seen in task 8's click-through.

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

Routes: `GET /review-router` (kept from the dev UI's and a render's tokens, as `/sharing` is: it names the
router and the tunnel); `POST /review-router/connect`, `POST /review-router/test`, `DELETE /review-router` (the
three answer 403 `macOnly` unless `c.var.principal.kind === 'this_mac'`, as `/sharing/connect` does). Keychain
accounts, constants in `environment/keychain.ts` added by task 5: `review-control-token`, `review-tunnel-token`,
`review-door-key`.
