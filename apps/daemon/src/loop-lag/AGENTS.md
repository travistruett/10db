# loop-lag

- `startLagMonitor` (made once in `daemon/start.ts`, stopped with the daemon) samples the event loop with Node's
  `monitorEventLoopDelay` and, each minute, writes one `daemon.log` warning (`component: 'event-loop'`, `p50Ms`,
  `p99Ms`, `maxMs`) only when the window's p99 is over 50 ms or its max over 250 ms: a freeze of seconds is one sample among
  thousands, so it shows in the max, not the p99. A quiet minute writes nothing.
- The sampler's 10 ms interval is taken off every value, so an idle loop reads 0.
- A request over 250 ms writes `slow request` (`component: 'http'`, route pattern, method, status, ms, the
  response's declared length or null) from `api/slow-requests.ts`. It never reads or copies a body to size it. Its
  time ends when the response is built, so a stream's body is not counted.
