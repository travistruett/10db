# apps/daemon/src/report

The rolling Report the Inbox pins (built): what changed since the builder last looked, or in the last 24 hours or 7
days. `GET /report?window=since_read|day|week` (`ReportDto`) and `POST /report/read` (marks it read) answer it; both are
refused to the 10db-task skill and to screens.

- It is read over a window from the store on every request, with no model call and nothing kept: `readWatchpointReadings`
  (`packages/db`) gives the readings of runs that read one in the window (hits cut to key, label, change and paths in SQL; runs
  that were cancelled or failed, or whose batch was abandoned, closed or failed, are left out), and `group-readings.ts`
  (pure) picks which count and groups the hits per watchpoint: a task shows once by its newest run, a run's reading is its
  newest readable one (as the landing hold reads it), and a newest reading that could not be read adds an unknown "Couldn't
  read the changes" line beside it. A risky hit, and a hit no rule table classed (`change` absent or `unknown`), is listed; an additive one is
  folded to a count with one line each.
- The sections are the night report's, not a copy: `night-report/morning-sections.ts` over `readMorningInputs`
  (decisions needed and setup health are the asks open now; assumptions, skipped lines and settings-only notices the
  window's; plan use per account: a Claude plan's share of its limit, tokens and dollars on a key or Bedrock, Codex tokens).
- Leaving the Report marks it read (`POST /report/read`; the app sends it as the builder goes back to the Inbox or opens a
  card from it, `decisions/2026-12-06-leaving-the-report-marks-it-read.md`). It sends the `until` of the since-read
  window last shown (capped at now, never before an earlier read), so work that landed while the Report was open stays
  unread. "Last read" is the app setting `report-last-read` (`getReportLastRead`, `setReportLastRead`). The since-read
  window starts there, or a day back before the first read. A read resets what the window holds; the open asks stay,
  since they still wait.
- `counts` are the Report's three tiles: decisions (open asks and setup health), worth knowing (listed hits,
  assumptions, skipped lines, settings-only notices) and routine (folded additive hits). The Inbox's pinned row shows only decisions as a
  number; for the rest it names the projects the news came from.
