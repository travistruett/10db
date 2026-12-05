# apps/daemon/src/night-report

The night report: what 10db did over a window, computed from its own store. `GET /night-report?since&until`
(`NightReportDto`) answers it and saves its Markdown under `<dataDir>/night-reports/`; the daemon writes one at 08:00
local for the night just ended (`scheduleNightlyBackup` at `NIGHT_ENDS_HOUR`); the `10db-task` CLI's `report` prints it.

- `@10db/db`'s `readNightReportInputs` only gathers rows; every rule is here, pure, over `NightReportInputs`.
  `compute.ts` is the sums; `attribution.ts` is the two rules the numbers rest on; `lanes.ts` replays lane use by
  the minute; `constraint.ts` names the binding constraint; `markdown.ts` writes the file.
- **Root outcome.** A task filed by the loop (a recorded follow-up, a CI fix's source batch via `ci_fix_of`, or the
  loop's own titles: "Resolve the open findings of", "Meet the acceptance criteria of", "Fix CI:", "Fix flaky test
  file") is credited to its root and counted as cost. Loop-filed work whose root cannot be found is cost with no
  outcome to credit. A new way the loop files a task is added to `createRootResolver`.
- **Verified landing.** A batch landed in the window and its own check was green: a pull request merged with its
  checks (or its required checks) last read passing, or a local batch whose ship check exited 0. A later green
  commit never redeems it. Main's own CI after the merge is not read, so the report says so.
- **Per-run figures match the planning scripts** (`runs.py`, `agg.py`, `lanes.py`) on the same window: the runs
  created in the window, grouped by project and provider. Hand-offs, sessions and checks count every row the run
  has, not only those in the window. Runs and rows are read from 30 days before the window.
- Lane figures replay the recorded states and waits per minute. A run records one wait at a time, so blocked time
  names the last wait, not every blocker.
