# One sign-in to Cloudflare connects this Mac to its router

- **Date:** 2026-12-22
- **Amends:** `decisions/2026-11-28-reviewers-reach-a-preview-through-a-router-on-cloudflare-and-a-door-that-takes-only-signed-requests.md`, for the Mac holding no Cloudflare API token

## Decision

Built (`apps/daemon/src/review-links/`: `cloudflare-sign-in.ts`, `cloudflare-account.ts`, `router-setup.ts`).

- **Set Up Review Links signs in to the builder's Cloudflare account and does the rest.** The builder ticks one
  account and presses Authorize. 10db finds the Worker `10db-review-router` there, puts a new random setup key on it,
  connects this Mac with that key and tests the road. Nobody copies an address or a key.
- **The sign-in is OAuth's authorization code with PKCE, as a public client.** 10db ships the client's id and no
  secret. Cloudflare sends the browser back to `127.0.0.1:41976`, where a listener lives for that one sign-in and
  takes only its own path, `Host` and state. The page is asked to show itself every time, so a program on this Mac gets no token
  unless the builder presses Authorize.
- **The Mac holds a Cloudflare access token for the seconds this takes**, in the daemon's memory alone. It can edit
  Workers in the ticked account and read that account's name and web addresses. It is revoked before anything is
  sent to the router, and on every other way out: a failure, a cancel, the daemon stopping. A daemon killed in
  between leaves a token nobody holds, which ends by itself.
- **The key goes only to a domain the same account holds.** The Worker must have the router's own bindings, and its
  domain must be an active zone of that account, or under one.
- **Each setup replaces the router's setup key,** so an older copy of it stops working. Macs already connected use
  their own tokens and don't notice.
- **The address-and-key form stays,** behind a small link, for a router someone else runs.

## Why

The first form asked for a "Router Address" and a "Setup Key" with no word on what either was or where it came from.
The key is printed once, on the terminal of whoever deployed the router, so even the builder who did that couldn't
say what to enter. Cloudflare lets a program read which secrets a Worker has but never their values, so 10db can't
look the key up; replacing it is the only way to know it, and costs nothing, since it is used once a Mac.

Turned down:

- **A router 10db runs for everyone:** every preview byte would pass through it, and 10db would hold strangers' work.
- **`wrangler login`:** its token can do nearly everything in every account, and it stays on disk.
- **A pasted API token:** the builder would have to choose its policies by hand, which is harder than the key.
- **Keeping the sign-in:** nothing after setup needs it.

Two parts are not built: installing the router for an account that has none, which the window links written steps for,
and opening the sign-in to people outside 10db's own Cloudflare account, which Cloudflare doesn't let anyone undo.
