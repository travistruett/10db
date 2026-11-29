# loop-lag

- `startLagMonitor` (made once in `daemon/start.ts`, stopped with the daemon) samples the event loop with Node's
  `monitorEventLoopDelay` and, each minute, writes one `daemon.log` warning (`component: 'event-loop'`, `p50Ms`,
  `p99Ms`, `maxMs`) only when the window's p99 is over 50 ms or its max over 250 ms: a freeze of seconds is one sample among
  thousands, so it shows in the max, not the p99. A quiet minute writes nothing.
- The sampler's 10 ms interval is taken off every value, so an idle loop reads 0.
- It reports a freeze whatever caused it; `../slow-work/AGENTS.md` names the unit of work (a request, timer tick,
  subscriber, session event or MCP call) that held the thread, with its query count.
