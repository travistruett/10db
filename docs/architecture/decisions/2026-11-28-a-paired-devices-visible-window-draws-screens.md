# A paired device's visible window draws screens

- **Date:** 2026-11-28
- **Amends:** `~/Agents/notes/10db/specs/2026-11-25-10db-remote-host-design.md` §4.3 (the Device row and the
  `/screens/claim` bullet)

## Decision

A Plan chat's `see_screen` may be drawn by a paired laptop's window as well as by a window on the host.

- **A device may claim.** On the share listener `POST /screens/claim` passes a device token and nothing else
  (`Share × ScreensClaim` in `apps/daemon/src/api/auth-matrix.ts`). This replaces "`/screens/claim` stays local".
  The main listener's row is unchanged. A revoked device's ask or answer is a 401, as on every share route, and
  an ask already waiting ends with a 401 when the device is revoked, as its sockets close.
- **The render token still never leaves the daemon.** A request claimed on the share listener carries `token: 'window'`
  (`WINDOW_READS`) in place of the render token, which still works only on the main listener. This replaces
  "render tokens never cross the network": none does, and none is accepted on the share listener.
- **The frame holds the window's full device token.** The frame opens at the host's address with
  `render=window` and no token (`apps/desktop/src/screens/render-params.ts` takes an `https://<name>.ts.net:4319`
  address only with `render=window`). It asks its parent by message; the window answers only its own frame, to
  the app's own origin, with its token. The token never enters the frame's address, storage or a refusal.
- **The daemon narrows only the requests that carry the header.** A device request on any route with
  `Tendb-Screen-Read: 1` (`SCREEN_READ_HEADER`) gets the `render` principal, so the render limits hold it: the
  `GET`s in `apps/daemon/src/screens/render-access.ts`, never a read that moves a mark, never a write, no claim
  or answer of a screen, and no stream ticket. The header only narrows; without it the same token keeps its full reach. The hold is on
  the frame's requests, not on the token.
- **A visible window is asked first.** Each ask says whether the window is in sight (`ScreenClaimInput`; none
  reads as visible). With only hidden windows asking, a request waits 3 s (`VISIBLE_WINDOW_GRACE_MS`) and for as
  long as a visible window is drawing another request, then goes to a hidden one, which refuses as before.

## Why

The Studio's own window is hidden most of the day, and a hidden WebKit page draws nothing, so without this a
Plan chat started from the laptop could never see a screen. The laptop's window is the one the builder is
looking at, so it draws them.

A render token over the network was turned down: it would add a second credential the share listener accepts
and a new path for one to leak. The frame instead reuses the device token the window already holds in memory.
Its frame is the app's own code at the app's own origin, so handing it the token gives it nothing the window
lacks; the header keeps the screen's drawing to a screen's reads, as on the host, so a screen still changes
nothing.

**Cost if wrong.** A device gains one more route, `POST /screens/claim`, and with it the screen requests' ids
and arguments. The frame holds a full device token: a bug in the app's frame code that skipped the header would
read and write as the device can, which is what the laptop's window can already do. A hidden window refuses up
to 3 s later than before. Turning it back is one matrix cell and the claim's token swap.
