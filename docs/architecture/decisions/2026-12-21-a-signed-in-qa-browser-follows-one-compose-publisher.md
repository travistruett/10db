# A signed-in QA browser follows one Compose publisher captured by the app runtime

- **Date:** 2026-12-21
- **Amends:** `decisions/2026-12-08-a-qa-lane-reaches-the-runtimes-app.md`, for a Compose copy app
  whose host listener belongs to the container engine rather than the runtime's process ledger

## Decision

After a Docker-enabled non-pass task app starts, the runtime may capture one Compose publisher for that launch,
whether its command is an ordinary app action or comes from a copy profile. The
engine must report one running container in the copy's named Compose project, from the copy's real root, on one
engine socket, with a nonempty Compose service and valid private TCP port published on the assigned exact
`127.0.0.1` port. When a profile exists, the observed service and private port must also equal its web binding.
The proof keeps the full container id.
An ambiguous or unreadable engine answer captures nothing.

The QA lease exposes only a fresh check of that captured publisher. It is false after release, stop, restart or
replacement, and never discovers a later container on the same port. A signed-in lane browser reads it before
judging the listener and again after probing the acceptor. Publisher approval is not cached or shared with an
in-flight request. Exactly one IPv4 loopback listener and the process accepting the probe must agree on PID
and start time. Neither may belong to a lane or a browser. Fixed-port refusals and the exact signed-in origin
still apply. Losing proof closes the browser, its cookies, proxy requests
and active tunnels.

The camera rechecks ownership after browser startup, just before opening the credential-bearing address.
Its proxy checks again before forwarding requests and opening tunnels, including redirects. The resulting
browser state is handed over only after a final check. An app without this proof stays signed out. Host-process apps retain the
ledger rule, and unsigned browsers retain the existing ledger, builder-app and Compose rules. This daemon path is
the same for every account provider.

## Why

A Compose app can be the runtime's exact launch even though the macOS listener is owned by the container engine,
so the runtime process ledger cannot name it. Trusting only the port, working-directory label or a later generic
Compose lookup would let a replacement app receive the test user's session. Capturing the engine identity at
launch and rechecking every boundary proves continuity without widening ordinary lane reach.

Turned down: treating any stack in the copy as the runtime app; discovering the publisher when a later lease asks;
keeping a positive cache; and running the login on copy identity alone. Each can transfer state to a replacement.
The cost is an engine read at each authenticated request and an incomplete signed-in check when proof is lost.
