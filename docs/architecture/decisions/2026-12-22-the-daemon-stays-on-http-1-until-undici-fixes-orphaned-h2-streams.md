# The daemon stays on HTTP/1.1 until undici fixes orphaned HTTP/2 streams

- **Date:** 2026-12-22
- **Amends:** `decisions/2026-11-26-the-daemon-fetches-over-http-1-until-node-26-fixes-aborted-h2-streams.md` (its
  **Return to HTTP/2** paragraph)

## Decision

- `mise.toml` moves to Node 26.15.1, which carries nodejs/node#67372, and the daemon's own calls stay on
  HTTP/1.1.
- **Return to HTTP/2** when a Node 26 release also bundles an undici with the fix for nodejs/undici#6143 (its open
  pull request is nodejs/undici#6335) and `mise.toml` moves to it. `outboundFetch` then calls the built-in fetch
  as it is.
- The `undici` dependency stays then too: `pinnedFetch` needs an `Agent` of its own to connect to fixed addresses.

Provider parity: unchanged; only the transport of the daemon's own calls is in question.

## Why

The earlier record named one upstream fix for two failures. Node's fix ends the wedge: the upstream
reproduction passed 1,032 MiB and kept growing on 26.13.0, and ends at 64 MiB on 26.15.1. The crash is
undici's: an aborted request's late answer becomes a stream with no `error` listener, and the idle timer's error
on it is uncaught. That issue is still open. The same local reproduction crashed 26.13.0 and not 26.15.1, which
is a sign and not a fix: nothing upstream says that the path is closed.

Staying costs one connection per concurrent request, which the daemon's few, small calls do not notice. A
crash ends every running lane.
