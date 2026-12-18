# A link's password is checked at 100,000 PBKDF2 iterations on Cloudflare's free plan, and Test reports a CPU overrun

- **Date:** 2026-11-28

## Decision

The router checks a link's password with PBKDF2-SHA-256 at 100,000 iterations (`PASSWORD_ITERATIONS` in
`apps/router/src/digests.ts`), on Workers' free plan, whose CPU limit is 10 ms a request. Only a request whose
secret's hash is right reaches the hash, one at a time per install, and a wrong password earns a wait of at
most 30 s for the link. The control API's `POST /check` with `password: true` runs one hash at that count before
its signed `hello`, so a CPU overrun reaches the Mac's Test as Cloudflare's error 1102 instead of failing a
reviewer's sign-in first.

## Why

- The coordinator's ruling (the R1 plan's call 4). R0 measured the hash live at 17 to 21 ms of CPU, about twice
  the limit, and Cloudflare answered every call (R0's report, "Final rerun"). 100,000 is production workerd's own cap, which it allows; 50,000 measured 6 to 12 ms.
- A link lasts at most 30 days and stores its own hash, so a lower count later reaches only new links; nothing
  stored has to be rehashed.
- Turned down: 50,000 iterations now (half the work for an attacker who has a stolen hash, to fix a limit
  Cloudflare doesn't hold today), and requiring the $5 plan (a cost for every builder before one is needed).
- Miniflare has no PBKDF2 cap and no CPU limit, so no test sees either; Test against the deployed Worker is the
  check.
