# The review tunnel's supervisor is the one writer of the door's table

- **Date:** 2026-11-28

## Decision

Only the review tunnel's supervisor (`createTunnel` in `apps/daemon/src/review-tunnel/tunnel.ts`) calls
`DoorHost.setTable`. It keeps the only table version counter. The links come from one source the caller hands it
with `Tunnel.serve(links)`, a function of `doorStarted` (true for the first table of a door's run):

- Every door start writes `{ v: 1, version, links: source(true) }`, or no links when there is no source, so a
  restarted door serves what the last one did with no call from anyone.
- `Tunnel.refresh()` runs on the supervisor's chain, one step at a time with the door's starts and stops: with
  the door up it bumps the version, writes `source(false)` and resolves once the door reports it; with no door,
  or when the door went away meanwhile, it resolves at once, and the next start writes the links.
- A source that throws, or a table the door doesn't report in time (it kept its old one), fails closed: the door
  stops, so no stale link is served, and starts again, so the start reads the source; `refresh` resolves once
  that table is reported, or the start fails. A start that serves no first table while the road is held backs
  off and tries again rather than halting the road.

The door counts a link's bytes by label from the table's `quotaFrom` and reports them in `used` lines, at most
once every 10 s and for every label before each `table` line, so the source can carry a count across a restart.

## Why

R1 let anything holding the `DoorHost` write a table, and the door restarted with an empty one, so a crash under
a live link left it dead until something wrote the links again. Two writers would also race on the version: the
door host refuses a version it already has, and a reported version would be taken for the other writer's table.

One writer on the chain that also starts and stops the door makes "the door serves the source" hold across
restarts, and keeps a table write from landing between a stop and a start. The cost is that `review-tunnel`
learns what a link's table entry is (`DoorLink`), which it imports from `review-door`'s entry point.

Turned down: a door that keeps its table on disk across restarts (a dead daemon's stale links would come back,
and expiry is the daemon's to judge), and a callback from the door host on each start (a second path to the
table, outside the chain that orders starts and stops).
