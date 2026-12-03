# apps/desktop/src/views/radar

Radar (`/radar`, `/radar/runs/$runId`, `/radar/topics/$topicId`, after Sessions in the rail). UI spec
`docs/superpowers/specs/2026-11-30-10db-radar-ui.md`, redesigned by the mock-up and plan of 2026-12-01; routes and
hooks: `daemon/radar-queries.ts`, `daemon/radar-topic-queries.ts`.

- Radar follows the rail's project picker; there is no project filter and no `?project=` on Home, a report or a
  topic. `/radar/topics/new?project=` only names the project a blank draft starts in (else the rail's);
  `?from=<runId>` is Track This, `?starter=<id>` a template and `?help=1` opens Help Me Draft docked. `?task=` opens `RadarTaskDrawer` over a report.
- New Topic (`new-topic-modal.tsx`, from the panel's New Topic and Ideas, the sparkles beside Check) is where a topic
  starts from a blank form: Help Me Draft, the templates (`topic-templates.tsx`: names, lines, rhythms) or Start From
  Scratch. An idea's Watch weekly in the Check box also starts one (`useStartWatch`: draft, save, first run).
  A "For <project>" section leads it (one per project with any, three at most) with the release watches the daemon
  recommends from the project's manifests; from the panel one starts a draft and opens `/radar/topics/<id>?recommended=1`.
  From Home (`onIdea`) a recommendation or template instead fills the Check box with a ready question
  (`topic-idea.ts`: `ideaQuestion`; the recommendation's pinned `version` gives "since 9.8.0", dropped when unknown; a
  template's `question` is in `STARTER_CARDS`), sets the project picker to the idea's project and runs nothing. While
  the box holds an idea its bar shows Customize… (the draft and editor above, prefilled) and a Watch weekly chip (a switch's off track vanishes on the composer);
  with it on, Check saves the idea as a topic through the draft, Save and Run Now endpoints (`useStartWatch`: a
  template on a daily or monthly rhythm is moved to weekly; the chip's model and effort are set on the topic) and
  opens the first run's report; off, it runs a one-off check. Clearing the box drops the idea.
- Panel (`radar-panel.tsx`): the bar (`shell/panel-actions.tsx`: New Topic), search, a Home
  row (with "N to read"), then `FolderGroup`s (`shell/folder-group.tsx`, fold kept by `shell/collapsed-projects.ts`)
  only for projects with work: Across projects first when it has any, then a folder per project holding its topics
  (a clock or tag, Draft, a pause icon, a dot for an unopened report from `seen-reports.ts`) and then its last 5
  one-off checks (a magnifier, a short age) and Show All. On hover a row's ⋯ (`radar-row-menu.tsx`) takes the place of
  its age or marks: Run Again and Check This Regularly for a check; Run Now, Pause or Resume and Delete Topic (Discard Draft)
  for a topic. Search adds `GET /radar/search` hits.
- Home (`radar-home.tsx`): the Check box (`research-box.tsx` with `ProjectsField`, which starts on the rail's
  project; a row picks one project, its tick adds more; the box is the chat's `Composer` (model chip on the left, Ideas and a labelled Check on the right; Enter and ⌘↵ send, no Attach); Ideas, the sparkles beside Check, opens New Topic)
  and one line on what it does, then Reports. The title row says what waits ("2 reports to read"), not "Radar"
  (`report-lists.tsx`: one list, the newest 8 plus any still to read; a row leads with the brief's first sentence,
  one to read is bright and marked New until opened, its open findings at the right from `finding-pills.tsx`).
- Report: `report-page.tsx` picks queued/running (`report-running.tsx`, with Watch It Work), failed
  (`report-failed.tsx`) or filed (`report-body.tsx`). The byline says what it checked and on which account; the brief
  sits in a raised Summary, with a plain line only when the account limited the run (`searchNote`); the run's facts
  sit under the report. `report-items.ts` makes one list of the findings (Act, Try, Watch) and what the run
  filtered out (the contract's `setAside`, shown as Filtered); `finding-list.tsx` draws it with filter chips, and
  `finding-drawer.tsx` opens one item at a time and steps through the list as shown (J and K, never under a dialog).
  A finding reads as `finding-body.tsx`'s document (what changed, where it touches, trade-offs side by side, the next step as a callout, sources
  from `finding-sources.tsx`); `finding-actions.tsx` is the drawer's bottom bar, keyed by finding. A decided finding's
  bar is its `OutcomeLine`.
- A topic is a form: `topic-form.tsx` draws the fields in sections (`WhatFields`, `WhenFields`, `WhereFields`,
  `JudgeFields`; `rhythm-fields.tsx`, `where-to-look-fields.tsx`) and `topic-options.tsx` the bordered Options block
  (account, cap with its description, Tell me), over `use-topic-form.ts`, the builder's edits over the server's values (an
  edited field keeps its value, any other takes the server's and is outlined for 2 s). `brief-values.ts` holds the
  smallest-patch logic. A saved topic's Settings tab (`topic-page.tsx`) is one form with `SavedBar` (Save Changes,
  Discard) and holds the leave guard while dirty.
- New Topic (`new-topic.tsx`) is a Stepper wizard over the same form: Topic, When (with Options), Where to look
  (sources, then measures). `topic-steps.ts` says which fields a step needs before the next opens; a step opens when
  every one before it holds, so a starter can jump to the last. The draft still patches each field as committed, and
  `DraftBar` is the one pinned bar (Discard Draft, a failed save if any, Back and Next; on the last step Run Once Now and
  Save Topic).
- Help Me Draft is one button on the Topic step, named for no vendor; inside, the conversation names its agent, Claude
  or Codex (`assistant-name.ts`: the harness of the topic's first project's account, which is where the daemon starts
  the conversation). It docks
  `topic-assistant.tsx` over `topic-conversation.tsx` beside the wizard (the rail folds), and the conversation starts
  the first time it opens (`POST /radar/topics/:id/conversation`); closing keeps it. The setup message is hidden.
- The topic page: status badge, three facts (next check or run, last seen or report, acted on) and Reports | Settings
  tabs (the open tab is local state). Watch It Work on a running report, and See What It Did in a report's ⋯, open
  `run-session-drawer.tsx`, read only, every step unfolded.
- Archive (`useArchiveRun`) is in a one-off check's rail ⋯ and its report's ⋯; an archived report, still readable by URL, shows a dim "Archived" in its byline and Unarchive in its ⋯. The daemon leaves archived runs out of the runs list, so the rail and Home drop it on the run event; opening it from the rail stays on the report.
- A finding or a report is discussed where it is read (`discussion.tsx`): an "Ask about this finding…" box (the
  chat's `Composer`, dictation and the model chip once the chat exists, no Attach) in the finding drawer's foot over Not
  Now and Make a Task, and under a filed report in `PinnedBarPage`'s bar. The first question makes the chat
  (`POST /radar/findings/:id/discuss` or `/radar/runs/:id/discuss`, which starts no turn) and sends the question with
  the setup in front of it (`discussion-setup.ts`: `withSetup`; the thread's `visibleText` shows only the builder's
  words and hides a setup-only message from an earlier build). The placeholder reads "Reply…" once a thread exists. A
  thread (`DiscussionThread`: a "Discussion" header with Open in Sessions, the kit's `ConversationList`, a working line
  that says "Working…" instead of "Waking up") draws under the item in a vertical `Splitter` (`DiscussionSplit`: one
  remembered share for every finding, double-click resets to 55/45, 160 px minimums, each pane scrolling on its own).
  The finding drawer's body is `fill` (its split scrolls, not the body). A report's discussion chat is
  `ResearchRunDto.discussionChatId`, a finding's is `chatId`; both are read by id (`GET /chats/:chatId`), so a
  discussion whose tab was closed still shows and takes questions; an archived one is started afresh. Run Again, Rename and Check This Regularly are in the report's ⋯.
- A report's name is `runLabel` (`run.name`, then the topic's, then the input) in the rail, Home, the title and the
  task's Why This Exists; Rename (`rename-run-modal.tsx`) is in the rail ⋯ and the report ⋯.
- The model chip (`radar-model-chip.tsx`) is the Sessions `ModelMenu` over the first picked project's `chat-models`, in the
  Check box and a topic's Options; for All or several projects it reads the account their runs would use (the daemon's `run-target`). Make a Task in `finding-actions.tsx` is a split button
  whose menu offers Keep as Principle or Record a Decision only when the run proposed one, opening the dialog prefilled.
- Settings › Radar is `views/settings/radar-section.tsx`.
