# A copy's port sits below the range Linux hands out too

- **Date:** 2026-12-22
- **Amends:** `decisions/2026-12-08-every-copys-app-command-is-told-a-port.md`

## Decision

`copyAppPort` names a port from 20000 to 32767: 20000 plus the copy's id, as a number, modulo 12768. It was
20000 to 39999. How the port is read from the id, and who is told it, stay as they were.

## Why

The range was meant to sit below the ports the system hands out. It did on macOS, which hands out 49152 and up,
but not on Linux, which hands out 32768 and up, and CI runs the test suite on Linux. There a client's port stays
taken for a minute after its connection closes, so an app started on it fails with `EADDRINUSE`. The review link
test runs a real app on its copy's port, and its start command waited for a server that had already ended, so the
link stayed Creating until the test gave up.

Measured in a Linux container after 4,000 loopback connections, with each port used once: 13 of 1,200 starts
failed on the old range, and none of 1,200 on the new one.

Turned down:

- **Setting the runner's own range in the workflow.** Every job that starts an app needs it, the end-to-end
  container included, and a new job without it brings the failure back.
- **An app that picks its own port in the test.** It leaves the port 10db names untested, and the next test that
  uses that port meets the same failure.

The cost: two standing copies name the same port once in 12,768 pairs, not once in 20,000, and most copies that
stand when 10db updates are told a new port from then on. A copy the runtime made keeps the port its journal holds.
