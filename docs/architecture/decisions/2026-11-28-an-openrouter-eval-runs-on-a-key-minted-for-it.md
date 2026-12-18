# An automatic OpenRouter eval runs on a key minted for it, capped at its money and revoked when it ends

- **Date:** 2026-11-28
- **Superseded by:** `decisions/2026-11-30-a-live-eval-bills-an-account-the-builder-picks.md`

## Decision

For each automatic eval of an OpenRouter suite the daemon mints a key with OpenRouter's provisioning API: `limit` is
the eval's cap, with an expiry past the eval's time limits. The key's hash, limit and expiry are written to the
eval's row before the first call; the value is never stored and is scrubbed from the eval's stored output. The key
is passed to both arms as the suite's `live.keys[].env`. When the eval ends it is disabled, its usage is read once it
settles and recorded as the eval's spend, and it is deleted; a restart does the same by the hash on the row. The
provisioning key is a Keychain item set in Settings › Billing and read only by the daemon. The builder's own key in
`.env` never enters an automatic eval. There is no eval proxy and no Docker egress lock for OpenRouter.

Direct Anthropic and OpenAI keys and Bedrock stay click only until an eval proxy (its own Core design) keeps the key
outside every sandbox and caps spend by reserving each call's worst case. The design is
`~/Agents/notes/10db/specs/2026-11-28-10db-live-evals-design.md` §3.

## Why

The gate already runs head code with the Docker socket and open container egress
(`decisions/2026-11-24-docker-reach-for-copies-is-unchanged-in-the-pilot.md`), so an egress lock around the eval
buys little while that code holds the socket: it can start a container off any network or bind-mount any file. The
only new exposure an eval adds is the key, and a minted key bounds it: the provider enforces the cap, and a leaked
key is worth at most the cap for the eval's length. A proxy was turned down for OpenRouter: it needs a Docker
egress lock that holds against head code, worst-case reservation per call and stream accounting, and it still fails
open where the lock does. Neither direct API mints a key with a hard spend cap (to confirm), so those keys get the
proxy later rather than a leak worth the builder's whole account now. The residual is overshoot by calls in flight
when the limit is reached, which the spike measures; actual spend is what is counted, so the next eval sees only
what is left.
