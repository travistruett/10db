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
- Topics (M2): Home's Topics table is `topics-table.tsx`; the panel groups topics by scope (`radar-panel.tsx`, Across projects then one group per project, a paused one dimmed with `IconPlayerPause`) and its search adds `GET /radar/search` hits. `/radar/topics/new` (`topic-route.tsx`) starts the draft once and replaces itself with `/radar/topics/$topicId`, which is New Topic's workspace (`new-topic.tsx`) while the topic is a draft and the topic page (`topic-page.tsx`) once saved. `?from=<runId>` is Track This. The workspace is the conversation (`topic-conversation.tsx`, a Plan-style chat read from the open chats; its setup message is hidden) beside the brief (`topic-brief.tsx`) in Plan's splitter (`topic-workspace.tsx`). Each brief value edits in place (`brief-field.tsx`: Enter or leaving saves one patch, Esc reverts; multi-control editors have Done) through the controlled editors of `brief-editors.tsx`; `brief-values.ts` turns an edit into the smallest patch. A report a topic made takes the topic's name (`run-label.ts`). Open Session on a running or failed report is `run-session-drawer.tsx`, the run's conversation read only.
- Discuss Report (M3): `discuss-report.tsx` sits in the report's header beside Track This; a project menu asks which when the run read several (it reuses finding Discuss's `ProjectItems`).
- Settings › Radar is `views/settings/radar-section.tsx`, noted in the settings `AGENTS.md`.
- Deviation from UI spec §5: Edit Topic opens the same in-place editors New Topic uses (each field saves as it is left, and unsaved text holds the leave guard) instead of a form with Save Changes and Cancel, so the topic page and New Topic behave alike.
- On-release rhythm (M3): `RhythmEditor` has "When a new release appears" (source, name, Check daily or weekly, Count any, minor or major, time); `rhythmWords` says "Mondays at 9:00 if claude-code has a new release" and the topic page's byline adds `releaseSeenWords` ("Last seen v1.2.3, checked 10 min ago").
- Starters (M3): `starter-topics.tsx` holds the New Topic split button (its menu is "Start from" the six starters) and the empty Topics table's cards (the first four, and a More starters menu). Each opens `/radar/topics/new?starter=<id>`, which starts the draft with the starter's brief (daemon `starters.ts`); the conversation then confirms it.
