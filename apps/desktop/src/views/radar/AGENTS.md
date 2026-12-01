# apps/desktop/src/views/radar

Radar (`/radar`, `/radar/runs/$runId`, after Sessions in the rail): the Research It home and a run's report.
UI spec: `docs/superpowers/specs/2026-11-30-10db-radar-ui.md`; routes and hooks: `daemon/radar-queries.ts`.

- `radar-view.tsx` draws the panel (`radar-panel.tsx`: All, Ready to Read, One-off checks) and the home or the
  report. `?project=` is the page's filter; `?task=` opens `RadarTaskDrawer` over the report (the task's own
  project is read from the task). Ready to Read is a run with an open Act or Try finding (`openActTry`);
  "New" is a report this window has not opened (`seen-reports.ts`, `localStorage`).
- Home: `research-box.tsx` (⌘↵ submits; `check-against.ts` holds the All projects rules), `run-list.tsx`,
  `radar-guide.tsx`. A run's name comes from its input (`run-words.ts` `runName`).
- Report: `report-page.tsx` picks queued/running (`report-running.tsx`), failed (`report-failed.tsx`) or filed
  (`report-body.tsx`). Act findings are `finding-card.tsx`, Try and Watch `finding-rows.tsx`, both over
  `finding-body.tsx`; `finding-actions.tsx` holds the four actions and their dialogs. A finding acted on folds to
  `OutcomeLine` (`finding-outcome.tsx`); Discuss does not fold it.
- Not built in M1: Discuss Report and Open Session on a run (no route or viewer for a Radar conversation);
  topics, New Topic and Settings › Radar (M2).
