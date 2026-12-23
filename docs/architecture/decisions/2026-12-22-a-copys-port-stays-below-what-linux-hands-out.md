# A copy's port stays below what Linux hands out, not only macOS

- **Date:** 2026-12-22
- **Amends:** `decisions/2026-12-08-every-copys-app-command-is-told-a-port.md`

## Decision

A copy that is not a pass's gets the port its id names between 20000 and 31999 (`copyAppPort`: 20000 plus the id,
as a number, modulo 12000), not up to 39999. Nothing else about the port changes.

## Why

The first range was chosen to sit below the ports the system hands out. That holds on macOS, which starts at 49152,
and not on Linux, where CI runs and which starts at 32768. Linux refuses to listen on a port an outgoing connection
holds or held in the last minute, so about one app start in 300 on CI drew a port it could not have. The app ended
with `EADDRINUSE`, and a start command that waits for its app then ran on: `review-links.test.ts` failed twice in 76
runs with a link still `building`. macOS lets a program listen on such a port, so a link on the builder's Mac could
not get stuck this way.

The costs: a local or pull-request copy that stands while 10db is updated is told another port at its next start and
in its teardown, once, and two standing copies name the same port one time in 12,000 a pair, not 20,000. Turned down:

- **Asking whether the port is free as a copy is cut.** The port can be taken between the asking and the app's start,
  and again before each later start in the same copy.
- **Reserving the range in CI's kernel.** Every job that starts a copy's app would need it, and the range would
  still not be what its reason says.
