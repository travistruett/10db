# Radar redesign: one project picker, a form for topics, and a Home that asks one thing at a time

Size: **Feature** (one implementer end to end; one review that blocks only on bugs and spec violations the
builder would see; the Radar e2e flow rewritten to the new screens). Nothing is Core.

The reference is the approved mock-up, `docs/superpowers/specs/2026-12-01-radar-redesign-mockup.html`. Open it
in a browser: the switcher at the bottom left moves between its five views. When this plan and the mock-up
disagree, the plan wins. The mock-up's colours are approximate, so use the app's theme and components, not the
mock-up's CSS.

## Brief

**What changes for the builder.** These are the builder's QA findings on M1 to M3, fixed in one PR.
- Radar follows the rail's project picker, and its own "All Projects" select is gone.
- The left panel shows a Home row, then project folders the way Sessions does. Each folder holds its topics
  and its one-off checks.
- Home asks one thing at a time:
  - **Ask once** (Research It), then **Keep watching**, the starter cards, while there are no topics or runs.
  - Once there are reports, **To read** and **Recent reports** replace the starters.
  - The Topics table, the first-run empty box and the help icon are gone.
- A topic is a **form** of real inputs, not a chat beside a click-to-edit brief.
  - A starter opens the form already filled, and nothing runs.
  - **Ask Claude** opens an optional side drawer that holds the topic's conversation. The conversation starts
    only when that drawer is first opened.
- A saved topic's page has a status badge, three facts (next check, last seen or last report, acted on), and
  Reports and Settings tabs. The Settings tab is the same form, with Save Changes and Discard.
- Pickers, selects, buttons and the bottom bar use one size, and a byline never doubles as a field label.

**What could go wrong, and how we'd know.**
- A field the assistant writes while the builder is typing in it. The form keeps the builder's unsaved value,
  takes the assistant's value only for fields the builder isn't editing, and outlines each field it changed.
- Moving Sessions' folder group and the rail's picker into `shell/` could change how Sessions and the rail
  look. Screenshots of both, before and after, are part of done.

**Calls the builder might disagree with.**
- A draft saves itself field by field, as now. A saved topic waits for Save Changes.
- The mock-up's Apply buttons on assistant suggestions are not built. The assistant proposes changes in its
  reply, and writes a field (outlined in the form) only when the builder agrees in the chat. Structured Apply
  cards would need a new tool, which is a later step if the chat proves clumsy.
- One-off checks sit inside each project's folder under a small "One-off checks" label, showing the last 5 and
  then Show All.

**Needed from the builder.** Nothing; the builder approved the mock-up on 2026-12-01.

**Provider parity.** The redesign is UI only, except that the topic conversation starts lazily, which is the
same Plan chat on every account. Nothing changes per provider.

## Parts (build in this order; commit after each green step)

### 1. Shared components, moved first
- `shell/folder-group.tsx` (with its CSS), lifted from `views/sessions/sessions-panel.tsx`'s private `Group_`
  and its `.group`, `.groupName` and `.folder` styles.
  - Sessions uses the lifted component, and its look must not change.
  - The folded state persists as `collapsed-projects.ts` keeps it now. Generalize that file by a key, and keep
    Sessions' stored key.
- `shell/project-picker.tsx`, the dropdown body lifted from `shell/project-switcher.tsx`: the "Find a project"
  search, rows of `ProjectTile`, name and the `tildePath` path, and an optional footer.
  - `ProjectSwitcher` uses it single-select, and must look exactly as now: the gear, and New Project in the
    footer.
  - It also exports `ProjectsField`, a multi-select for forms:
    - The trigger is a button the height of an input, holding an optional dim lead ("Check against"), the
      picked projects' tiles, and the label ("10db", "2 projects" or "All projects").
    - The dropdown is the same body, with a checkbox on each row and **All projects** as the first row.
  - The rules stay in `views/radar/check-against.ts`. The field never goes empty: unticking the last project
    keeps it. Its footer line is "Findings go to …" (`whereFindingsGo`).
- `shell/section-label.tsx`, lifted from the Board task drawer's private `SectionLabel`: uppercase, dim, with
  a hairline to the right as in the mock-up. The Board uses it too.

### 2. Panel (`radar-panel.tsx`)
- `Panel` with title Radar; its control is a "+" that makes a New Topic in the rail's project. Then
  `PanelSearch`, as now.
- A **Home** row, with a "N to read" badge when runs have open Act or Try findings.
- `FolderGroup`s in Sessions' order:
  - First **Across projects**, for topics and runs that read several or all projects, and only when it has
    any.
  - Then one folder per active project.
- Each project folder holds, in order:
  - the dashed create row "New Topic" (Sessions' create-slot class), which makes a draft in that project
  - its topics: an icon by rhythm (a tag for on-release, a clock for timed), "Draft" in dim text for a draft, a
    pause icon when paused, and a dot when a report hasn't been opened (`seen-reports.ts`)
  - a dim "One-off checks" label, then that project's last 5 runs that have no topic, then Show All
- The search's hits stay as they are now.
- Remove the All, Ready to Read and One-off checks rows, and the `?project=` filter everywhere in Radar (the
  route search param, `radar-view.tsx`, `ProjectFilter`'s use in `radar-home.tsx`). The Factory keeps
  `ProjectFilter`.

### 3. Home (`radar-home.tsx`, `research-box.tsx`)
- `TitleRow` "Radar". `PageIntro`'s description is "Standing research on what changes in the world, checked
  against your projects.", followed inline by `GuideLink` "How Radar works", which opens the existing guide. Its
  one action is `NewTopicButton`, the split button.
- **Ask once**: the research box.
  - The textarea, with the placeholder from the mock-up.
  - A bottom bar: `ProjectsField` with the lead "Check against" on the left, and Research It ⌘↵ on the right.
    Both are the same height.
  - The "Findings go to…" line moves into the picker's footer.
  - The box defaults to the rail's project.
- **Keep watching**, shown only while there are no topics and no runs:
  - a 3-column grid of starter cards (icon, name, one line, and a rhythm chip, from `starters.ts`)
  - a card makes a draft from that starter in the rail's project, then opens the form
- **To read**: one card per run with an open Act or Try finding, newest first. Each card has the name, the
  pills (n act, n try), a one-line brief that truncates, and the project and when.
  - With topics but nothing to read, one dim line reads "You're caught up. Next: <topic>, <when>."
- **Recent reports**: the last 10 runs, in fixed columns: name (truncates), project, pills or "Nothing new",
  and when. The whole row opens.
- Delete `topics-table.tsx`, the first-run `EmptyState`, the help `ActionIcon` and the "Nothing for X yet"
  branch. The guide modal stays.

### 4. The topic form (`topic-form.tsx`, new; replaces `topic-brief.tsx`, `brief-field.tsx`, `brief-editors.tsx` and `topic-workspace.tsx`)
- Sections use `SectionLabel`:
  - **What**: Name (`TextInput`); "What do you want to stay on top of?" (an autosize `Textarea`, with the
    mock-up's example as its placeholder); Projects (`ProjectsField`, no lead; its help line is "Each run reads
    these projects' code, instructions, goals and open tasks.").
  - **When**: a `SegmentedControl` with [On a schedule | When a release ships].
    - Schedule: Runs [Daily, Weekly, Every two weeks, Monthly], then a weekday or a day of the month, "at",
      and a time.
    - Release:
      - Watch: a [GitHub | npm] SegmentedControl and a name `TextInput`
      - Check: [Daily | Weekly], then a weekday, "at" and a time
      - Count: [Any release | Minor or bigger | Major only]
      - the help line from the mock-up
    - Every control is `size="sm"` with a fixed width, so the row doesn't reflow.
  - **Where to look**:
    - Sources: one row per source, with a URL `TextInput`, a [Primary | Lead] `Select` and a remove
      `ActionIcon`, then "Add a source", then its help line.
    - Read first, and Leave alone: `TagsInput`.
  - **How to judge it**: Measures, one `TextInput` per measure, then "Add a measure".
  - **Account, spend and notifications**, folded by default (a `Collapse` under a dim toggle):
    - Account (`Select`)
    - Cap per run (`NumberInput`, in tokens)
    - Tell Me (a `SegmentedControl` with [When there's something to act on | Every report])
- Inputs are always inputs. Nothing is click-to-edit.
- **Draft mode** (New Topic):
  - The form holds local state, and each field patches the draft when it is committed (blur, Enter, or a
    select's change), through the existing `PATCH /radar/topics/:id`.
  - A server value replaces a field's local value only while that field has no unsaved edit. A field that
    changed from the server (the assistant writing it) gets a brief outline, about 2 s, using the primary
    colour.
  - A sticky bottom bar, every button `size="sm"`:
    - Discard Draft (red text, confirm)
    - a dim status, "Draft saved · 12:41", or the field error
    - Run Once Now
    - Save Topic (primary)
  - Save Topic waits for in-flight patches, checks Name, the objective, Projects and the rhythm, and shows
    each problem on its field instead of a toast.
- **Saved mode** (the topic page's Settings tab):
  - The same form over local state.
  - The bar appears only when something is dirty: "N unsaved changes" · Discard · Save Changes, as one PATCH.
  - The leave guard (`useReportUnsaved`) holds while it is dirty.
- `brief-values.ts` can stay if the form needs its smallest-patch logic; otherwise remove it.

### 5. New Topic (`new-topic.tsx`, `topic-route.tsx`)
- Header:
  - `TitleRow`: the name, or "New Topic", with a "Draft" badge.
  - `PageIntro`: "From the <starter> starter. Change anything, then save." for a starter, otherwise "A topic
    runs on a schedule and reports only what changed since last time."
  - One action: **Ask Claude** (a sparkle icon, default variant).
- A blank draft shows the callout from the mock-up above the form, with a **Draft with Claude** button.
- **Ask Claude** opens a `SurfaceDrawer` titled "Ask Claude", about 420 px wide, holding the existing
  `topic-conversation.tsx` chat, without its setup message. Closing the drawer keeps the conversation.
- **The conversation starts lazily** (daemon):
  - `draft()` in `apps/daemon/src/radar/topics.ts` stops creating the chat.
  - A new route, `POST /radar/topics/:id/conversation`:
    - idempotent: returns the linked chat when there is one
    - 409 for a topic that is not a draft
    - creates the Plan chat in the draft's first project, links it (`setTopicChat`) and titles it "New
      Topic: <name>", in that order
    - then sends the first message
  - `topicDraftFirstMessage` becomes:
    - read the draft with `get_topic_draft`
    - reply with at most three short, concrete suggestions as a numbered list
    - write a field with `update_topic_draft` only after the builder agrees
    - never re-ask about a field that is already filled
  - The contract, the route, the hook in `daemon/radar-queries.ts` and the API docs all change with it.
- **Track This** (`?from=<runId>`): the draft is made with the run's input as its objective, cut to the
  field's maximum. `StartTopicDraftBody.seedText` becomes that prefill. No chat starts.
- **Starters:** the draft is made filled from the starter. No chat starts.
- The "New Topic draft" first-line hiding in `topic-conversation.tsx` stays for the setup message.
- Delete the splitter, the brief panel, "Show Brief", "Topic brief n of m" and the old footer.

### 6. Topic page (`topic-page.tsx`)
- `TitleRow`: the name, plus a status badge (Active in green, Paused in grey).
- `PageIntro`: the objective, cut to one line. Actions, all `size="sm"`: Run Now, Pause or Resume, and a ⋯
  menu holding Delete Topic (with a confirm).
- Three fact cards:
  - **Next check** (on-release) or **Next run**, or "Paused".
  - **Last seen** (on-release: the version and when it was checked, or "Couldn't read the feed: …" in red),
    else **Last report**.
  - **Acted on**: "n of m findings".
- `PageTabs`: Reports | Settings.
  - **Reports**: a `Table` with `layout="fixed"`. The columns are Report (the title, plus a one-line brief
    that truncates), Findings (150 px of pills) and When (150 px). The whole row opens the report.
  - **Settings**: the topic form in saved mode.

### 7. The rest
- The report page needs no change, apart from checking that its header buttons are one size.
- **e2e** (`apps/desktop/e2e/sessions.spec.ts`, the Radar test): rewrite it for the new screens with the
  same coverage. It also checks that a starter opens a filled form with no conversation, and that Ask Claude
  starts the conversation. The flow:
  1. Research It
  2. the report
  3. Make a Task, then Why This Exists
  4. Not Doing This
  5. a blank New Topic, filled through the form and saved
  6. Run Now, then the report
  7. Discuss Report
  8. Pause, with the panel's pause icon
  9. a starter's filled form
  10. Ask Claude, which opens the drawer and starts the conversation (needs a script-book entry), then
      Discard Draft
  11. Settings › Radar
  
  Keep the axe scans where they are now, at 1280 and 480.
- **Docs:**
  - Rewrite `apps/desktop/src/views/radar/AGENTS.md`, and update `apps/daemon/src/radar/AGENTS.md` for the
    lazy conversation.
  - Add a decision file, `docs/architecture/decisions/2026-12-01-a-radar-topic-is-a-form-and-its-conversation-is-optional.md`.
    It supersedes `2026-11-30-new-topic-edits-each-brief-field-in-place-and-a-draft-outlives-the-page.md`;
    mark that file superseded, following the decisions README.
  - Give `docs/superpowers/specs/2026-11-30-10db-radar-ui.md` a line at the top pointing to the mock-up and
    this plan for the redesigned screens.
- **Tests:** no rendered-component tests. Keep any existing pure test that still applies, and delete tests
  for code that is removed. The e2e is the check.
