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
- A new decision file in `docs/architecture/decisions/` (its README gives the format), named for "a paired
  device's visible window draws screens". It reverses two sentences of spec §4.3 ("`/screens/claim` stays local"
  and "render tokens never cross the network"), so it says what replaces each: a device may claim; the render
  token still never leaves the daemon; the frame holds the window's full device token; the daemon narrows only
  the requests that carry the header; and the cost if wrong.

**Implements**, exactly: `ScreenClaimInput`, `WINDOW_READS`, `SCREEN_READ_HEADER`, `VISIBLE_WINDOW_GRACE_MS`,
`claim(signal?, ask?)`, the matrix cell, `DaemonConnection.screenRead`. All are quoted at the end of this card.

**State-table rows:** all of "A screen's hand-off", quoted at the end of this card.

**The daemon.**

- The matrix: `Share × ScreensClaim` passes `Device` and nothing else. The Main row is unchanged.
- The claim route parses an optional `ScreenClaimInput` body (none reads as visible) and passes it to the broker.
  For a `device` principal it answers the request with `token: WINDOW_READS`; the render token the broker made
  stays in the daemon and still works only on the main listener.
- `credential.ts`, share listener only: a device token on an `Api` route with `SCREEN_READ_HEADER` gets the
  principal `{ kind: 'render' }`, so the limits that hold a render token (`mayRead` and its like in `app.ts`)
  hold it: GETs a screen shows, never a read that moves a mark, never a write. The header's value is `1`, and it only ever narrows. Without it the same
  token keeps its full reach: the hold is on the frame's requests, not on the token.
- The broker follows the hand-off table: visible and silent waiters first, the grace, then a hidden one. While a
  visible window is drawing (a request it claimed is still open) a new request waits for that window's next ask
  and never goes to a hidden waiter; the request's own 20 s limit still ends it. Use the broker's existing
  timers; the grace is one timer per held request.
- No new GET route, so nothing to classify in `render-access.ts`. Run the contracts generator.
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
  refused a POST to an `Api`-class route (`POST /projects`, not a screens route) and a GET outside
  `render-access.ts`, and the same GET without the header passes.
- One table on the broker's hand-off with a faked timer: the four "waiting" rows. It is not core: it has its own
  value card and counts against the pull request's non-core cap.
- Extend task 3's second window in `inbox.spec.ts`, after task 5's steps (merge the branch first): with the main page closed or navigated away (it would
  claim), a Plan chat's `see_screen` returns a picture drawn by the second window.

`Value: protects=only a paired device may draw screens over the share listener, held to a screen's reads;
fails_when=a render token or a revoked device passes there, or the header widens a device's reach;
why_new=permissions (the auth matrix); no_claim=that a real WKWebView frame captures over the tailnet`.

For the broker's table: `Value: protects=a screen goes to a window that can draw it; fails_when=a hidden window
takes a request a visible one was asking for or drawing; why_new=not core, one of the pull request's non-core
tests and within the cap; no_claim=that two real windows interleave this way`.

**Spec:** "4.3 The auth matrix" (amend the Device row and the `/screens/claim` bullet in this change), "5.3
Tickets" (a render scope still gets none).

## Quoted from the index

The index is the source; these are copied from it word for word.

**Interfaces.**

```ts
// packages/contracts/src/shape-screens.ts
/** What a window says with its ask. Absent reads as visible, as a window that says nothing does. */
export const ScreenClaimInput = z.object({ visible: z.boolean() });
/** `token` of a request handed to a paired device: the frame reads over the window's own connection. */
export const WINDOW_READS = 'window';
/** On a device's request, with the value `1`: hold it to what a screen may read (`screens/render-access.ts`). */
export const SCREEN_READ_HEADER = 'Tendb-Screen-Read';
// apps/daemon/src/screens/broker.ts
export const VISIBLE_WINDOW_GRACE_MS = 3_000;
claim(signal?: AbortSignal, ask?: { readonly visible: boolean }): Promise<ScreenRenderRequest | null>;
// apps/daemon/src/api/auth-matrix.ts
[Listener.Share]: { [RouteClass.ScreensClaim]: pass(Credential.Device), /* the rest unchanged */ }
// apps/desktop/src/daemon/connection.ts
export interface HostRef { readonly name: string; readonly url: string }
export interface DaemonConnection { /* url, token, readOnly?, fetch? as today */
  /** The Mac this window shows when it is not this one. */ readonly host?: HostRef;
  /** A frame drawing a screen over the window's own token: the daemon holds it to a screen's reads. */
  readonly screenRead?: boolean;
}
/**
 * In the app, the first call of a load pins `HostState.selected`. A later call that reads another selection
 * reloads the window and never resolves, so a client is never swapped onto another Mac in place.
 */
export const resolveConnection: ConnectionResolver;
```

**State-table rows** (a screen's hand-off; a waiter is visible, hidden, or silent, which is treated as visible).

| Waiting when a request arrives | Outcome |
| --- | --- |
| a visible or silent waiter | handed to it, oldest first |
| only hidden waiters; a visible ask within the grace | held; the next visible ask takes it; at the grace's end a hidden waiter does |
| only hidden waiters; a visible window is drawing another request (it claimed one that is still open) | held for that window's next ask; a hidden waiter never takes it while that request is open |
| only hidden waiters; no visible ask within the grace, none drawing | handed to a hidden waiter, which refuses with `WINDOW_HIDDEN`, as today |
| none, and no ask within `rendererFreshMs` | refused at once: "10db's window isn't open", as today |
| a device's ask | the request's `token` is `WINDOW_READS`; the render token stays in the daemon |
| a window that turns hidden after it asked | it refuses itself, as today |
| a revoked device's ask or answer | 401 |
