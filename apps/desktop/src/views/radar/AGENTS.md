# apps/desktop/src/views/radar

Radar (`/radar`, `/radar/runs/$runId`, `/radar/topics/$topicId`, after Sessions in the rail). UI spec
`~/Agents/notes/10db/specs/2026-11-30-10db-radar-ui.md`, redesigned by the mock-up and plan of 2026-12-01; routes and
hooks: `daemon/radar-queries.ts`, `daemon/radar-topic-queries.ts`.

- Radar follows the rail's project picker; there is no project filter and no `?project=` on Home, a report or a
  topic. `/radar/topics/new?project=` only names the project a blank draft starts in (else the rail's);
  `?from=<runId>` is Track This, `?starter=<id>` a template and `?help=1` opens Help Me Draft docked. `?task=` opens `RadarTaskDrawer` over a report.
- New Topic (`new-topic-modal.tsx`, from the panel's New Topic and Ideas, the button beside Check; from Home it takes Home's project picker, not the rail's) is where a topic
  starts from a blank form: Help Me Draft, the templates (`topic-templates.tsx`: names, lines, rhythms) or Start From
  Scratch. An idea's Watch weekly in the Check box also starts one (`useStartWatch`: draft, save, first run).
  A "For <project>" section leads it (one per project with any, three at most) with the release watches the daemon
  recommends from the project's manifests; from the panel one starts a draft and opens `/radar/topics/<id>?recommended=1`.
  From Home (`onIdea`) a recommendation or template instead fills the Check box with a ready question
  (`topic-idea.ts`: `ideaQuestion`, worded against the pin, not its number, so a weekly topic's question stays true:
  "What's changed in Mantine since the version ampsio pins (9.8.0 today), and does any of it matter?", the parenthesis dropped
  when the version is unknown; a template's `question` is in `STARTER_CARDS`), sets the project picker to the idea's project and runs nothing. While
  the box holds an idea its bar (in a narrow box, a row under it) shows Customize… (the draft and editor above, prefilled, over the box's projects; the editor then offers Back to Check, which
  drops the draft and returns to Home with the box as it was, text, idea, Watch weekly and projects, kept in `idea-box.ts`
  and given back only through that Back) and a Watch weekly toggle button (`aria-pressed`; a switch's off track vanishes on the
  composer and a chip's check icon shifts the text, so on is the accent border and text colour at one width);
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
- Home (`radar-home.tsx`): a row with the project picker (`ProjectsField`, which starts on the rail's
  project; a row picks one project, its tick adds more) and the right-aligned "How Radar works" link, the only help, over the Check
  box (`research-box.tsx`: the chat's `Composer` (model chip on the left; on the right a pair of `xs` buttons, Ideas bordered and Check filled, which keeps its fill, faded,
  while it can't start; Enter and ⌘↵ send, no Attach); Ideas opens New Topic), then Reports; the box and the list share one gutter. The title row says what waits ("2 reports to read"), not "Radar"
  (`report-lists.tsx`: one list, the newest 8 plus any still to read; a row leads with the brief's first sentence,
  one to read is bright, with a dot before its title until opened). At a row's right are its open findings as three numbers
  (`finding-counts.tsx`), in columns named once above the list, To do, To try and To watch: no badge or icon per row, a zero
  dimmed, To do in the primary color, and hovering lists the findings' titles, read then. A run with no report says its state there.
  A topic's page draws the same rows (`ReportRows`). In a narrow list a title takes two lines and the line under it the whole width.
  The Try verdict is "Worth trying" on a finding and "To try" over a count, never "Try 3", which reads as a third attempt.
- Report: `report-page.tsx` picks queued/running (`report-running.tsx`, with Watch It Work), failed
  (`report-failed.tsx`) or filed (`report-body.tsx`). The byline says what it checked and on which account; the brief
  sits in a raised Summary, with a plain line only when the account limited the run (`searchNote`); the run's facts
  sit under the report. A running report (`report-running.tsx`) makes its Working card the one thing that moves: an accent border, a header row (dots `Loader`, "Working" at title weight, the timer dim, Watch It Work at the right), a dim "Now" label with the step the agent is on on its own ellipsized line, a hairline and the "Usually a few minutes" footer; Paused, Stopping and Waiting keep the layout. The step is `toolDoing` of the live tool call, else
  the last tool call in the conversation's items, already read for Watch It Work. The skeleton cards stay still and dim.
  `report-items.ts` makes one list of the findings (Act, Try, Watch) and what the run
  filtered out (the contract's `setAside`, shown as Filtered); `finding-list.tsx` draws it as one raised list under section headers
  (Act, Worth trying, Watch: a dot in the verdict's colour, Worth trying's a ring, the name, "· N" and, for Act, a dim gloss; a group with no rows is skipped;
  rows carry no tag and Act titles are bright at weight 500). Filtered items fold into one footer button (`aria-expanded`,
  "Show N filtered" with the reasons counted); it opens them in place under a "Filtered · N" header and becomes "Hide filtered".
  `report-body.tsx` keeps that open state per report, collapsed until the footer is pressed. There are no filter chips.
  `finding-drawer.tsx` opens one item at a time and steps through the list as shown, Act, Try, Watch, then the filtered rows
  only while they are open (J and K, never under a dialog); folding the filtered rows closes a drawer open on one.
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
- Archive (`useArchiveRun`) is in a one-off check's rail ⋯ and its report's ⋯, and archiving the report that is open goes to Home; an archived report, still readable by URL, shows a dim "Archived" in its byline and Unarchive in its ⋯. The daemon leaves archived runs out of the runs list, so the rail and Home drop it on the run event; opening it from the rail stays on the report.
- A finding or a report is discussed where it is read (`discussion.tsx`): an "Ask about this finding…" box (the
  chat's `Composer`, dictation and the model chip, no Attach; before the first question the chip is the pre-pick `RadarModelChip` over the project's default account, applied to the chat before the question is sent with the switch `DockedModel` uses, and kept until it has been applied) in the finding drawer's foot over Not
  Now and Make a Task, and under a filed report in `PinnedBarPage`'s bar. The first question makes the chat
  (`POST /radar/findings/:id/discuss` or `/radar/runs/:id/discuss`, which starts no turn) and sends the question with
  the setup in front of it (`discussion-setup.ts`: `withSetup`; `visibleText`, which `discussion-entries.ts` runs for the thread, shows only the builder's
  words and hides a setup-only message from an earlier build). The placeholder reads "Reply…" once a thread exists. A
  thread (`DiscussionThread`: a "Discussion" header with the chat's access control (`ChatAccessControl`, `sessions/AGENTS.md`) and Open in Sessions, the kit's `ConversationList`, a working line
  that says "Working…" instead of "Waking up") draws under the item in a vertical `Splitter` (`DiscussionSplit`: one
  remembered share for every finding, double-click resets to 55/45, 160 px minimums, each pane scrolling on its own).
  The finding drawer's body is `fill` (its split scrolls, not the body). A report's discussion chat is
  `ResearchRunDto.discussionChatId`, a finding's is `chatId`; both are read by id (`GET /chats/:chatId`), so a
  discussion whose tab was closed still shows and takes questions; an archived one is started afresh. Run Again, Rename and Check This Regularly are in the report's ⋯. A thread has a × ("Hide discussion") in its header that collapses it to the ask box, and the box offers "Show discussion" (typing or sending also reopens it): the chat stays on its report or finding, and which are hidden is kept per chat in localStorage (`discussion-hidden.ts`). An Inbox card uses the box alone, with a thread of its own (`../inbox/card-thread.tsx`). The Board's task drawer uses both parts too (`../board/task-chat.tsx`): its thread has a tab of its own, so it can't be hidden (`hideable`), and its box is one line at rest (`quiet`) with suggested questions while it is used; a task's question carries no setup.
- A discussion (and the topic conversation) docks what its chat waits on in place, as Sessions does: the question cards
  (`PermissionRequest`) and, in the composer's place, the first permission ask (`DockedAsk`), so a refusal that becomes
  an approval card, a question or a judge's hold is answered there. It also asks where the work happens: while its chat's work state is
  choosing, `docked-work-choice.tsx` docks Sessions' `WorkBar` over the composer, wired as `chat-tab.tsx` wires it
  (`POST /chats/:id/work`; Esc hides it by `barHidden`, keyed by `askedAt`), and the turn resumes by itself once the builder picks. On the report page the thread, its
  header's content (a 36 px band whose background and hairline span the pane; its text stays in the column), messages and working line share the report's reading column
  (`DiscussionThread`'s `column`). Every docked composer offers model and effort; the Workbench page composer talks to a
  pass's task session, not a chat, and keeps none.
- A report's name is `runLabel` (`run.name`, then the topic's, then the input) in the rail, Home, the title and the
  task's Why This Exists; Rename (`rename-run-modal.tsx`) is in the rail ⋯ and the report ⋯.
- The model chip: a topic's Options uses `radar-model-chip.tsx`, the Sessions `ModelMenu` over the account the run resolves to
  (the daemon's `run-target`). The Check box uses `check-model-chip.tsx`: one check is one run on one account, so with more than
  one connected account it lists every account's models under the account's name (the resolved account first, its default marked; the chip itself says only the model, and the menu opens below it and flips or shifts to fit the window, `MENU_FITS_WINDOW`),
  and a pick carries its account (`accountId` on `POST /radar/runs`, or the topic's own `accountId` when Watch weekly saves it).
  The run works in a scratch folder, so any account reads any project. With one account it is the plain chip. Make a Task in `finding-actions.tsx` is a split button
  whose menu offers Keep as Principle or Record a Decision only when the run proposed one, opening the dialog prefilled.
- Panes that scroll (the report body and a finding's body; a discussion's thread fades its own ends) draw `shell/scroll-edges.tsx`'s
  light inner shadow on the top or bottom edge only while content is hidden past it (`useHiddenEdges`); none at rest.
- Settings › Radar is `views/settings/radar-section.tsx`.
- A model picked before a discussion's first question is the chat's starting model: the engine notes a model change (`model_change`) only once the conversation holds a message, so no "Now on …" divider says it. `CheckModelChip` with several accounts keeps the account the run resolves to open (its label, main models and More Models) and folds each other account into one row with a sub of its models; a pick on a folded account shows a check and the model dim on its row.
