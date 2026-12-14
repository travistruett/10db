# apps/desktop/src/served

The phone's app: the window's views under their own entry, frame and router, served by the daemon at `/app/` on the
share listener. It reaches only what a paired device may (`api/auth-matrix.ts`).

- Build: `pnpm --filter @10db/desktop build:app` (`vite.app.config.ts`, page `app.html`, base `/app/`, public files
  in `served-public/`: the manifest, `sw.js` and PNG icons copied from `src-tauri/icons/icon.png`) writes `dist-app/`.
  `prepare-sidecar.ts` runs it first, so the bundle carries it; the daemon finds it through `resolveServedAppDir`.
- See it in a browser with no TLS or pairing: `pnpm dev` (Vite answers `/app/...` with `app.html`), then open
  `/app/inbox` under the UI URL it prints, at about 412 x 915. With no stored device a dev page uses `resolveConnection`'s
  dev token, as the window's browser mode does; a built page with none shows `UnpairedPage`.
- `served-connection.ts`: same-origin connection, token from `device-session.ts` (`localStorage` `tendb.device`:
  device id, token, the Mac's name). Every call goes through `watchedFetch` (`DaemonConnection.fetch`): a 401 on a
  stored device means the Mac removed it, so the token is dropped, the Mac's name kept (`tendb.removedFrom`) and
  the page reloads onto "This device was removed from <Mac>. Pair it again to reconnect." `/events/head` is asked once
  per connect because `/health` answers a revoked token with its public form. The stream takes tickets as the window's
  does (`daemon/events.ts`).
- `reload-when-stuck.ts` (`useReloadWhenStuck`, in `ServedFrame`): still reconnecting 20 s after the app comes back
  to the front, the page loads itself again, once per return, and only for an outage already under way at the
  return (a newer healthy status ends it; a later outage keeps the views and the pill). A phone that slept with
  Tailscale idle can wake to requests that hang on a gone connection, which a reload clears; the worker's kept shell
  opens it with no signal. The connect's `/events/head` lookup is bounded at 3 s, so no try leaves a request in
  flight to fill the browser's few connections to the Mac.
- `pair-page.tsx` / `pairing.ts`: `/app/pair#code=` posts the code to `POST /devices/pair` without a credential, keeps
  the answer, then makes Turn On Notifications its main button (a tap, which Chrome needs to ask; `usePushSwitchFor`
  with a client built from the stored token, since no daemon is connected yet), then Install
  (`beforeinstallprompt`) and Open Inbox. The fragment is cleaned from the address on first read.
- `served-frame.tsx`: the narrow layout with none of the window's chrome (no traffic lights, drag regions or rail):
  views draw into the same `FrameSlotsContext`. A view's panel (the Inbox's list) is a sheet that shows first; picking
  a row closes it. The routes keep the window's ids (`/inbox`, `/factory`, `/settings/$section`) so views that read
  `from: '/inbox'` work. An address the phone lacks says it is in the window.
- Factory is `FactoryGlance`: the window's five figures, read-only, counting Workbench passes as the window does
  (`views/factory/live-passes.ts`). Its first tile counts runs that wait on the builder ("runs wait on
  you"), not cards: a flag or a Look card holds no run, so it can read 0 beside an Inbox of cards, and only the Inbox
  badge says "need you". Settings is `ThisDevice`: Forget This Device calls
  `DELETE /devices/me`, then clears the token.
- `cant-reach-mac.tsx`: once the status has been `reconnecting` for 10 s, a card above the push banner says the
  phone can't reach the Mac and what to check (Tailscale on the phone, the Mac awake); the list sheet's foot moves
  up by `--cant-reach-space`. Android gets Open Tailscale (`intent://#Intent;package=com.tailscale.ipn;end`); iOS
  can't be sent to another app from a web page, so it gets words only. The same help shows on the connecting screen
  once the first connection has failed and 6 s have passed (`CONNECTING_HELP_AFTER_MS`; `App`'s `connectingHelp`,
  passed to `DaemonProvider`).
- `sw.js` waits at most 3 s (`PAGE_WAIT_MS`) for the Mac to answer a page load, then opens the kept shell and drops
  that answer unkept (its hashed files were never fetched). Whichever of the answer and the wait comes first decides
  once; a page that wins is stored without being waited for, and a failed store never costs the page. With Tailscale off the phone still holds the Mac's
  address and the request hangs for the OS's TCP timeout, so without the bound the installed app shows only its
  launch screen and the help above never runs. `service-worker.test.ts` runs the worker's source against a fake scope.
- `push-banner.tsx`: on the Inbox, while push is Off (not blocked or unsupported), a card sits
  in the flow above the nav (the content ends above it; the list sheet's foot moves up by `--push-banner-space`)
  with Turn On and a Not Now that keeps it away on this phone (`tendb.pushBannerDismissed`). Its hook mounts only
  on the Inbox, so it reads the state again on each visit.
- Push (`push-subscription.ts`, the switch on This Device): permission, then `GET /push/key`,
  `pushManager.subscribe`, `PUT /devices/me/push`; off deletes both. It needs the worker (`getRegistration`), so it
  reads "can't show notifications" in a dev page, which registers none.
- `sw.js` keeps the page and `assets/` for no signal and never caches a daemon answer. A push shows the card's kind
  and headline only. A tap on `/app/inbox/<id>` opens the matching Open row, including grouped or later rows
  (`deep-link.ts` keeps the list sheet from covering it). For a stale tap show its own read-only resolution
  or explain why the card is unavailable. Never substitute another card.
- `notification-cleanup.ts` snapshots this worker's tagged notifications before a complete current open-Inbox read.
  A fresh request after the snapshot checks which cards still qualify for builder or returned pushes.
  It closes only entries whose verified id no longer qualifies. Failed reads and notifications shown during the
  read stay visible. Launch, foreground, reconnect, Inbox changes and a worker message after a push ask again.
- A failed pairing says why in words (`pairingFailureText`), never a status number: 401 the code didn't work, 429
  too many tries, anything else the phone can't reach the Mac.
