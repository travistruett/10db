# The review door takes no WebSocket in the first version

- **Date:** 2026-11-28

## Decision

The review door answers every `Upgrade` request with 501 and never opens a WebSocket to a guest server. The
review loop's spec (§2.4) had 4 WebSockets a link; that limit is not built. An app that needs one shows without
it in a review link.

## Why

`cloudflared` 2026.11.2 answers 502 when it upgrades a request to a Unix-socket origin (R0, unknown 3), and the
door listens on a Unix socket so that no sandboxed lane with loopback on can reach it. A WebSocket can't arrive
by that road, so the door refuses it plainly rather than forward half of one.

The later fix is a loopback port for the door, with `cloudflared`'s profile allowing only that port; it needs the
door's socket rule rewritten as a port rule and the Seatbelt test extended to match, so it waits for a project
that needs a WebSocket in review.
