# loop-lag

- `startLagMonitor` (made once in `daemon/start.ts`, stopped with the daemon) samples the event loop with Node's
  `monitorEventLoopDelay` and, each minute, writes one `daemon.log` warning (`component: 'event-loop'`, `p50Ms`,
  `p99Ms`, `maxMs`) only when the window's p99 is over 50 ms. A quiet minute writes nothing.
- The sampler's 10 ms interval is taken off every value, so an idle loop reads 0.
- A request over 250 ms writes `slow request` (`component: 'http'`, route pattern, method, status, ms, response
  bytes) from `api/slow-requests.ts`. Its time ends when the response is built, so a stream's body is not counted.
