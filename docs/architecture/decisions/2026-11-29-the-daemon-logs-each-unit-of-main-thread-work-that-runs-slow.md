# The daemon logs each unit of main-thread work that runs slow

- **Date:** 2026-11-29

## Decision

- Every unit of the daemon's own work on its one thread is timed and its SQLite statements counted
  (`apps/daemon/src/slow-work`): an HTTP request's handlers, a timer tick (`systemClock.setTimeout`, so the
  scheduler, retention and every sweep), an event-bus subscriber, a runner session event and an MCP tool call.
- A unit over 100 ms or over 100 statements writes one `slow work` warning (`component: 'slow-work'`: `kind`,
  `unit`, `ms`, `queries`). A quick unit writes nothing. This replaces the `slow request` log of
  `api/slow-requests.ts`, which measured a request's wall time and so was mostly the 25 s `/screens/claim` long
  poll.
- Only the synchronous part of a unit counts: the time until its code returns, or, for an async function, until it
  returns its promise (an HTTP request: each middleware and handler as Hono runs it; work a handler does after its own await, a body read included, is not timed). A wait is not the daemon's work. The work
  after an await is measured only where it is a unit of its own (a timer tick, a subscriber, an MCP call each
  start their own). The runner's `started` and `turn_complete` events await in their handlers, so they are not timed.
- A timer or subscriber is named by the code that set it (`name file.ts:line`, two frames), because it is an inline
  function; a request by its method, route pattern, query names (never values, which may be tickets) and caller (the skill,
  the origin, or the user agent), so a `GET /inbox` line says whether it was filtered and who asked; an MCP call by
  its tool.
- Statements are counted by wrapping the better-sqlite3 statement methods once per process
  (`packages/db/src/query-count.ts`), so a drizzle read and a hand-prepared one both count, on any connection.

## Why

- A 3.3 s stall on 11-28 fell outside any request, and 235 of the request log's 253 lines were the long poll. The
  log could not say what held the thread.
- Wall time makes a long poll look slow; the part that holds the thread is the part before the first await.
- A statement count catches a read that is quick but grows with the data (`GET /inbox?state=OPEN` ran about 220
  statements, one send read per card) before its time is slow enough to see.
- Measuring through `async_hooks` would time every continuation exactly, at a cost on every promise in the
  daemon; not taken. What the unit's own await hides is left to the event-loop lag log
  (`apps/daemon/src/loop-lag`), which still reports a freeze whatever caused it.
