# slow-work

- `createWorkMeter` (made once in `daemon/start.ts`, installed with `installWorkMeter`, removed when the daemon
  stops) times a unit of main-thread work and counts its SQLite statements (`queryCount` from `@10db/db`). A unit over
  `SLOW_WORK_MS` (100) or `SLOW_WORK_QUERIES` (100) writes one `slow work` warning (`component: 'slow-work'`,
  `kind`, `unit`, `ms`, `queries`) to `daemon.log`. A quick unit writes nothing.
  `decisions/2026-11-29-the-daemon-logs-each-unit-of-main-thread-work-that-runs-slow.md`.
- Only the synchronous part counts. `measure` ends when the function returns, and an async function returns its
  promise at its first await, so a wait (a long poll, a git call) is never counted. A unit that has to be timed
  across awaits is not one unit: time the sync parts.
- What is timed: HTTP requests (`api/request-meter.ts`: `meterRequests` wraps each middleware and handler in the
  router, since `cors` and `validator` await before `next()` and a meter around the chain would end inside them,
  so a handler behind a validator is timed, though work a handler does after its own await is not; named `GET /route/:pattern?queryNames from caller`: the
  query's names never its values, and the caller is `agent-skill`, the request's origin or its user agent, so a
  line says whether a read was filtered and who asked), timers (`systemClock.setTimeout`
  in `clock`, and the scheduler's tick, whose body awaits the branch reads, so its two synchronous runs are units, and the picture retry interval in `daemon/start.ts`), bus subscribers (`events/bus.ts`), the runner's
  session events (`meteredItems` over `handle.events`; `started` and `turn_complete` await in their handlers and
  are left out) and explore sessions' events, and MCP tool calls (`mcp/server.ts`, `builder/server.ts`).
- A timer or subscriber is an inline function, so `meteredCallback` names it by the code that set it
  (`callSite`: `function file.ts:line < caller file.ts:line`). To time a new kind of work, wrap it in
  `measureWork(kind, name, run)` and add a `WorkKind`. With no meter installed (a test) work runs unmeasured.
- Slow work is timed per unit, so a timer whose tick publishes events also reports the subscribers inside it.
