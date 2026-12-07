# The review shell has its own origin and frames the app

- **Date:** 2026-11-28

## Decision

Designed, not built. The design is `~/Agents/notes/10db/specs/2026-11-28-10db-review-loop-design.md` (§2.2, §3.2,
§3.4).

- A review link opens the **review shell**, a small static page the router serves at `<label>.<domain>`. The
  shell holds the sign-in, the notes list, Send, each note's status, the version pill and the asleep page.
- The preview runs in a frame at a second origin, `app-<label>.<domain>`. Both names are first-level names under
  one registrable domain, so the two are different origins on the same site.
- **The picker in the app only reports.** It sends each selection and each client-side route change to the
  shell with `postMessage`, addressed to the shell's origin. The shell accepts messages only from the frame's
  window and origin and treats them as the page's claims. The note's words are typed in the shell. Send is the
  shell's request, on the shell's origin.
- **Each origin has its own cookie.** The shell's session cookie is `__Host-`, `HttpOnly`, `SameSite=Strict`.
  The app's is set by a one-use ticket the shell puts in the frame's first address, and lets the app's scripts
  load the app and nothing else. That first request goes on to the door, which sets the build's own sign-in
  cookies, and is made again for each new build.
- The frame is sandboxed with scripts, same-origin, forms, modals, popups and downloads allowed and without
  `allow-top-navigation`, so the app can't replace the shell. `enter` and `notes` need the shell's exact `Origin` and a JSON content type.
- The link's secret is in the URL fragment of the shell's address. The shell reads and clears it; no app code
  runs on that origin.
- **Framing is declared, never stripped silently.** A project's guest adapter says either that its guest build
  allows the shell's origin to frame it, or that the door may replace `X-Frame-Options` and `frame-ancestors` on
  its answers. A build that forbids framing with neither declared fails its health check with that reason.
- The shell's own policy allows script and connections to itself only and that one frame, and forbids being
  framed.
- A note can have no selection. On a page the picker can't enter, a reviewer still writes text-only notes.

## Why

- **Preview code could impersonate the reviewer.** With the picker and the notes route on the app's own origin,
  any script in the app, an agent's included, could post notes with the reviewer's cookie, and a service worker
  could intercept the control requests. That was harmless while no model read a note unasked. With triage on, a
  forged note is text an agent acts on. A separate origin puts sign-in and Send out of the app's reach.
- **Why the same site.** A frame on another site has its cookies treated as third-party, which Safari blocks,
  so the app's own sign-in would fail inside the frame. Same-site keeps them. The cost is that the app can set
  a cookie for the shared domain; the `__Host-` prefix, the exact `Origin` check and the JSON content type cover
  that.
- **Why declared framing.** Real apps forbid framing (the builder's own sends `frame-ancestors 'none'` and
  `X-Frame-Options: DENY`). Removing those headers quietly would change the security of the thing under review
  without the builder knowing.
- **Turned down:** the picker posting notes from the app's origin (the design of 2026-11-27); a popup or a
  second tab for notes (the reviewer loses the page they are pointing at); a browser extension (an install).
