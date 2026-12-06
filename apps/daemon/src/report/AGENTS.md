# apps/daemon/src/report

The rolling Report the Inbox pins (built): what changed since the builder last looked, or in the last 24 hours or 7
days. `GET /report?window=since_read|day|week` (`ReportDto`) and `POST /report/read` (Mark Read) answer it; both are
refused to the 10db-task skill and to screens.

- It is read over a window from the store on every request, with no model call and nothing kept: `readWatchpointReadings`
  (`packages/db`) gives each run's newest watchpoint reading in the window, and `group-readings.ts` (pure) groups the hits per
  watchpoint. A risky hit, and a hit no rule table classed (`change` absent or `unknown`), is listed; an additive one is
  folded to a count with one line each.
- The sections are the night report's, not a copy: `night-report/morning-sections.ts` over `readMorningInputs`
  (decisions needed and setup health are the asks open now, assumptions and skipped lines the window's, plan use per
  account: a Claude plan's share of its limit, tokens and dollars on a key or Bedrock, Codex tokens).
- "Last read" is the app setting `report-last-read` (`getReportLastRead`, `setReportLastRead`). The since-read window
  starts there, or seven days back before the first Mark Read. Mark Read resets what the window holds; the open asks stay,
  since they still wait.
- `counts` are what the Inbox's pinned row says: decisions (open asks and setup health), worth knowing (listed hits,
  assumptions, skipped lines) and routine (folded additive hits).
