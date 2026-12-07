# An urgent fix skips the install window

- **Date:** 2026-12-07
- **Amends:** `2026-11-25-self-updates-install-in-windows.md`

## Decision

A staged build whose commits beyond the running one include a `fix(daemon):` or an unscoped `fix:`
subject does not wait for the 90-minute window of the last install. With work running, the factory
drains for it once the builder's wait limit has run. The window after a drain released at its cap
still applies, and running work is cut off no sooner than before. When GitHub can't say what the build
carries, it waits as any other.

## Why

A staged build holding daemon fixes waited up to 50 minutes for the window while the faults it fixed
kept affecting lanes.

## Rejected

A label or a trailer marking a fix as lane-unblocking: it depends on someone remembering it. Every
`fix:` of any scope: a desktop fix doesn't unblock a lane, and each one would restart the daemon.

## Cost

More fixes mean more restarts.
