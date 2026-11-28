# Task 7: Plan chats see the app's screens while the builder is on the laptop

Read the index's Brief and Global Constraints first. Size: Core (permissions: a new cell in the auth matrix; a
render path over the share listener). Goal task `tsk_01a21a42-37b0-77df-848b-165d97dbaf58`. Builds on tasks 2 to
4. No Rust. A fresh implementer.

**Files:**

- `packages/contracts/src/shape-screens.ts`; `apps/daemon/src/api/auth-matrix.ts` and `auth-matrix.test.ts`;
  `api/credential.ts`; `api/app.ts` (the claim route, the CORS `allowHeaders`); `screens/broker.ts`;
  `screens/AGENTS.md`.
- `apps/desktop/src/screens/screen-render-host.tsx`, `draw-screen.ts`, `render-params.ts`, `render-app.tsx`,
  `AGENTS.md`; `src/root.tsx` (its advice sentence); `daemon/client.ts` (the header).
- `docs/superpowers/specs/2026-11-25-10db-remote-host-design.md` §4.3; `docs/architecture/03-trust-boundaries.md`.

**Implements**, exactly: `ScreenClaimInput`, `WINDOW_READS`, `SCREEN_READ_HEADER`, `VISIBLE_WINDOW_GRACE_MS`,
`claim(signal?, ask?)`, the matrix cell, `DaemonConnection.screenRead`.

**State-table rows:** all of "A screen's hand-off".

**The daemon.**

- The matrix: `Share × ScreensClaim` passes `Device` and nothing else. The Main row is unchanged.
- The claim route parses an optional `ScreenClaimInput` body (none reads as visible) and passes it to the broker.
  For a `device` principal it answers the request with `token: WINDOW_READS`; the render token the broker made
  stays in the daemon and still works only on the main listener.
- `credential.ts`, share listener only: a device token on an `Api` route with `SCREEN_READ_HEADER` gets the
  principal `{ kind: 'render' }`, so the limits that hold a render token (`mayRead` and its like in `app.ts`)
  hold it: GETs a screen shows, never a read that moves a mark, never a write. The header only ever narrows. A
  limit that asks the broker which request a render token belongs to needs the request's id: send it as the
  header's value and look it up there.
- The broker follows the hand-off table: visible and silent waiters first, the grace, then a hidden one. Use the
  broker's existing timers; the grace is one timer per held request.
- The CORS `allowHeaders` gains `SCREEN_READ_HEADER`.

**The window.**

- `ScreenRenderHost` sends `{ visible: document.visibilityState === 'visible' }` with each ask. It still refuses
  with `WINDOW_HIDDEN` itself when it turned hidden after asking.
- A request whose token is `WINDOW_READS`: the frame's address carries `render=window` and the host's address,
  and no token. `parseRenderParams` accepts a loopback address as today, or, only with `WINDOW_READS`, an https
  address ending `.ts.net`. The frame posts `{ source: 'tendb-screen', kind: 'needs-token' }` to its parent;
  `drawScreen` answers only its own frame (`event.source`), to the app's own origin, with the window's token.
  `RenderApp` then reads with `{ url, token, readOnly: true, screenRead: true }`, and the client adds the header.
- The token never enters the frame's address, storage or a refusal's reason.

**Tests.**

- `auth-matrix.test.ts`: the new cell, in the existing table (a missing cell still fails it).
- One wiring test through `app.request` on the share listener, in `api/request-path.test.ts`: a device claims; a
  revoked device gets 401; a render token gets 401 on every share route; a device request with the header is
  refused a POST and a GET outside `render-access.ts`.
- One table on the broker's hand-off with a faked timer: the three "waiting" rows.
- Extend task 3's second window in `inbox.spec.ts`: with the main page closed or navigated away (it would
  claim), a Plan chat's `see_screen` returns a picture drawn by the second window.

`Value: protects=only a paired device may draw screens over the share listener, held to a screen's reads;
fails_when=a render token or a revoked device passes there, the header widens a device's reach, or a hidden
window takes a request a visible one was asking for; why_new=permissions (the auth matrix);
no_claim=that a real WKWebView frame captures over the tailnet`.

**Spec:** "4.3 The auth matrix" (amend the Device row and the `/screens/claim` bullet in this change), "5.3
Tickets" (a render scope still gets none).
