# apps/daemon/src/night-report

The night report: what 10db did over a window, computed from its own store. `GET /night-report?since&until`
(`NightReportDto`) answers it, and with `save=true` writes its Markdown under `<dataDir>/night-reports/`; the daemon writes one at
08:00 local for the night just ended (`scheduleNightlyBackup` at `NIGHT_ENDS_HOUR`), and on start when it is missing; the `10db-task` CLI's `report` prints it.
With no window named it covers the last night, and before 08:00 the night still running, from 19:00 to now. The
saved files (`saveMorningReport`, `catchUp`) name their ended night outright, never through that default, so a start
before 08:00 never saves a partial night; the 08:00 job allows its timer to fire a minute early (`scheduledNightEnd`).

- `@10db/db`'s `readNightReportInputs` only gathers rows; every rule is here, pure, over `NightReportInputs`.
  `compute.ts` is the sums; `attribution.ts` is the two rules the numbers rest on; `lanes.ts` replays lane use by
  the minute; `constraint.ts` names the binding constraint; `markdown.ts` writes the file.
- **Root outcome.** A task filed by the loop (a recorded follow-up, a CI fix's source batch via `ci_fix_of`, or the
  loop's own titles: "Resolve the open findings of", "Meet the acceptance criteria of", "Fix CI:", "Fix flaky test
  file") is credited to its root and counted as cost. Loop-filed work whose root cannot be found is cost with no
  outcome to credit. A new way the loop files a task is added to `createRootResolver`.
- **Verified landing.** A batch landed in the window and its own check was green: a pull request that merged
  (credited at GitHub's merge time, from its runs' landing rows; with none recorded it is counted in no night) by
  auto-merge or with its required checks passing, or
  a local batch whose last ship check was the full check and exited 0. Only the root's own runs earn it; a landed
  follow-up is cost. Delivery is judged by the batch's PR URL, not the project's mode now. A later green
  commit never redeems it. Main's own CI after the merge is not read, so the report says so. A green landing whose
  run has a target 10db times at landing that is not met, or has no reading, is `target_not_met` or
  `target_unread` and not verified (`decisions/2026-12-05-10db-measures-the-check-at-landing.md`): read from the
  run's stored acceptance rows, never measured again. Reports already saved are not rewritten.
- **Per-run figures match the planning scripts** (`runs.py`, `agg.py`, `lanes.py`) on the same window: the runs
  created in the window, grouped by project and provider. Hand-offs, sessions and checks count every row the run
  has, not only those in the window. Runs and rows are read from 30 days before the window.
- **Review rounds** (`review-rounds.ts`, over `@10db/db`'s `readReviewedRuns`) ignore the window: the 50 tasks with
  the newest review or QA verdict, counts only. The same runs size each rigor's default review rounds, stored by the
  08:00 job and at each start, never by a GET
  (`docs/architecture/decisions/2026-12-06-review-rounds-are-sized-from-10dbs-own-runs.md`).
- **Stopped runs** (`stopped-runs.ts`, over `team`'s records) ignore the window too: two weeks, counts only, beside the tasks
  finished and the cards the builder had to decide in them. It is the
  measure `docs/architecture/decisions/2026-12-21-10db-finishes-a-stopped-run-itself.md` is kept or dropped by.
- Lane figures replay the recorded states and waits per minute. A run records one wait at a time, so blocked time
  names the last wait, not every blocker.
- **The morning sections** (`morning-sections.ts`, pure over `NightReportInputs`): decisions needed and setup health are
  the asks open now (a card whose stored tier is `ask` and decider the builder; setup health is the ones that own
  `your_hands`), assumptions are the window's `assumptions` rows, skipped lines are the window's `skipped:` cards except
  those marked `CardType.SettingsChanged` (changed settings and no skipped call: `settingsChanged`; a card from before markers is told by its old title), and
  plan use per account sums the window's sessions by account. A Claude plan shows its share of the plan's limit; a
  keyed or Bedrock account shows tokens and dollars marked "no plan limit"; a Codex plan shows Codex tokens.
  Asks are counted apart from statuses and rule cards in `asksByKind` and `otherCardsByKind`.
- **Where it is read:** the saved file (`save=true`, the CLI's `report`, the 08:00 job and the start catch-up) and the
  CLI. It posts nothing: what the builder asked to be told of is the Inbox's Updates (`../updates/AGENTS.md`), and
  Activity is 10db's log.
- **Card diet.** A card with no choice that does work is not an ask. Notices: a
  failed Radar run, a ready report, "app did not start" (so setup health does not list it).
  A Slack picture post a retry can clear and a skipped listing with nothing to run are statuses. Stay asks: a Slack
  failure a retry cannot fix (revoked token, missing scope, channel without the bot), skipped cards with calls or config,
  assumption questions (an override files a change task; they become report lines with Override when the Inbox
  report ships), sign-in offers, failed ships and a hard judge outage. `inbox_items.tier` and `decider` keep what a
  card is, so the report counts asks apart.
