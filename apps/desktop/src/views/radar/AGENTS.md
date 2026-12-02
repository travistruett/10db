# apps/desktop/src/views/radar

Radar (`/radar`, `/radar/runs/$runId`, `/radar/topics/$topicId`, after Sessions in the rail). UI spec
`docs/superpowers/specs/2026-11-30-10db-radar-ui.md`, redesigned by the mock-up and plan of 2026-12-01; routes and
hooks: `daemon/radar-queries.ts`, `daemon/radar-topic-queries.ts`.

- Radar follows the rail's project picker; there is no project filter and no `?project=` on Home, a report or a
  topic. `/radar/topics/new?project=` only names the project a blank draft starts in (else the rail's);
  `?from=<runId>` is Track This and `?starter=<id>` a starter. `?task=` opens `RadarTaskDrawer` over a report.
- Panel (`radar-panel.tsx`): a Home row (with "N to read"), then `FolderGroup`s (`shell/folder-group.tsx`, fold kept
  by `shell/collapsed-projects.ts`): Across projects first when it has any, then a folder per project holding the dashed
  New Topic row, its topics (icon by rhythm, Draft, a pause icon, a dot for an unopened report from `seen-reports.ts`)
  and a "One-off checks" label with its last 5 runs and Show All. Search adds `GET /radar/search` hits.
- Home (`radar-home.tsx`): Ask once (`research-box.tsx`, the rail's `ProjectsField`; ⌘↵ submits), then Keep watching
  (`StarterCards`, only with no topics and no runs), else To read and Recent reports (`report-lists.tsx`, pills from
  `finding-pills.tsx`).
- Report: `report-page.tsx` picks queued/running (`report-running.tsx`), failed (`report-failed.tsx`) or filed
  (`report-body.tsx`). Act findings are `finding-card.tsx`, Try and Watch `finding-rows.tsx`, both over
  `finding-body.tsx`; `finding-actions.tsx` holds the four actions. A finding acted on folds to `OutcomeLine`.
- A topic is a form: `topic-form.tsx` draws the fields in sections (`WhatFields`, `WhenFields`, `WhereFields`,
  `JudgeFields`; `rhythm-fields.tsx`, `where-to-look-fields.tsx`) and `topic-options.tsx` the bordered Options block
  (account, cap with its description, Tell me), over `use-topic-form.ts`, the builder's edits over the server's values (an
  edited field keeps its value, any other takes the server's and is outlined for 2 s). `brief-values.ts` holds the
  smallest-patch logic. A saved topic's Settings tab (`topic-page.tsx`) is one form with `SavedBar` (Save Changes,
  Discard) and holds the leave guard while dirty.
- New Topic (`new-topic.tsx`) is a Stepper wizard over the same form: Topic, When, Where to look (sources, then
  measures), Review (`topic-review.tsx`: a summary with an Edit per block, then Options). `topic-steps.ts` says which
  fields a step needs before the next opens; a step opens when every one before it holds, so a starter can jump to
  Review. The draft still patches each field as committed, and `DraftBar` is the one pinned bar (Discard Draft, the
  saved time, Back and Next; on Review Run Once Now and Save Topic).
- The assistant is one button on the Topic step, "Draft with Claude" or "Draft with Codex" (`assistant-name.ts`: the
  harness of the topic's first project's account, which is where the daemon starts the conversation). It docks
  `topic-assistant.tsx` over `topic-conversation.tsx` beside the wizard (the rail folds), and the conversation starts
  the first time it opens (`POST /radar/topics/:id/conversation`); closing keeps it. The setup message is hidden.
- The topic page: status badge, three facts (next check or run, last seen or report, acted on) and Reports | Settings
  tabs (the open tab is local state). Open Session on a running or failed report is `run-session-drawer.tsx`.
- Discuss Report: `discuss-report.tsx` beside Track This in the report's header.
- Settings › Radar is `views/settings/radar-section.tsx`.
