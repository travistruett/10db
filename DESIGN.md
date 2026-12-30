# 10db design system

The UI is a dense operations console: many workstreams, one inbox, quick keyboard answers. It
favors legibility and calm over decoration.

- **Library:** Mantine 9 components and theme tokens only. Icons: Tabler, stroke 1.5, size 16
  in dense lists and 20 elsewhere.
- **Color scheme:** dark by default; light is a toggle and must be equally usable. Never hard-code
  colors; use theme tokens (`var(--mantine-color-…)`) so both schemes work.
- **Palette:** [Selenized](https://github.com/jan-warchol/selenized): Selenized dark paints the
  dark scheme and Selenized light the light one (`apps/desktop/src/theme.ts`), with every value
  exactly as Selenized defines it: never mixed, lightened or darkened, and never adjusted to reach a
  contrast ratio. Text is fg_0, bright text fg_1 and dimmed text dim_0, on bg_0; controls and
  light-variant backgrounds are bg_1, hovering on bg_2. An accent is drawn in its base value and
  hovers in its bright one; text on a filled accent is bg_0, as in reverse video. Every Mantine hue
  maps to a Selenized accent (teal is cyan, pink and grape are magenta, indigo is violet, lime is
  green), so no stock Mantine color appears.
- **Primary color:** blue. Status colors: blue = running, yellow = waiting on a human, orange =
  paused (limits), red = failed, green = done or ready, gray = queued or cancelled. Green is the only
  "OK" color for a task or goal; don't use cyan or teal for success there. A connection's status (Overview,
  Integrations, an account's state) is the exception: teal = works, yellow = needs the builder, gray = off, never
  green or red, and its dot always comes with words. Every card in the Inbox's Open state waits on the
  builder, so its kind mark (in the card's meta line) stays yellow, a flag's too: red there would read as an
  error. Waiting holds what the builder waits on someone else for; waiting on someone shows as a line on
  the row, not a color. A status is
  never told by color alone: a bare dot means running, a dot with a ring waits on the builder (yellow, or red for
  a failure), and failed, paused and done are icons in their colors. Green on a Sessions row means landed (a pull request merged,
  or the branch merged into its base on a `local` project).
- **Type:** system font stack; monospace for IDs, paths, commands and logs.
- **Density:** `size="sm"` controls in lists and tables; `md` in forms and dialogs.
- **Board cards:** compact `Paper`s that drag from anywhere on the card, with no handle: a pointer drag
  starts after a few pixels of movement, so a click still opens the card, and Space picks a focused card
  up. A card that can't move (In progress, Needs you, Done) says why in a tooltip. The card's actions menu
  sits in its corner and keeps its own clicks and keys. Human columns sit left of the system columns,
  and Needs you is the first of those: what waits on the builder is read before what is on its way.
  Open columns flex (`flex: 1 1 0`) between 216 and 380 px, so they fill the window; the board scrolls
  sideways only when the open columns can't fit at 216 px. It runs to the content's edges and fades there, so a
  column past an edge is seen to go on, and an open card is kept clear of its drawer. An empty
  column folds to a 44 px rail: its label turned on its side and its count. The rail is the column's
  drop target, so it still takes a card. Ready stays open while empty, because its foot holds Add
  Task. The builder can collapse the human columns (Icebox among them) and Done with the chevron in
  the column's header, and open a rail again with the chevron on it; the choice is remembered per
  project in this browser (`localStorage`, `tendb.board-collapsed.<project id>`), not on the daemon.
  A card's face is the task's short name (regular weight, so the column names lead, and 500 only on a card that
  asks something; at most two lines; the whole title is its tooltip) and at
  most **one short line**, the thing the builder would act on or wait for ("Asks you a question", "3 review
  problems", "After Export invoices", "2nd in line"). A card its column already explains has no line. A run under
  way adds a thin track of its steps. Cards of one goal that sit together share the goal's title once, above the
  first. A card has no badges, icons row, why, or links: the drawer holds them, and the card's screen-reader
  summary still speaks them. A parked task, in a human column, is a card like any other. The ⋯ menu shows while
  the card is pointed at or the keyboard is on it, never because a closed drawer gave the card its focus back.
- **Board depth:** depth comes from tone, not lines, and every tone is a Selenized background. A column
  with cards is a recessed tray (`--tendb-color-column`) under a header band of its own tone, with a soft
  `bg_1` edge; an empty column or rail is an unfilled dashed slot. Cards are raised (level 1 of the
  Elevation below: the card tone, `--tendb-color-card`, and the `lift` shadow) with no outline of their own. The pair swaps between schemes, because Selenized
  dark lightens from `bg_0` and Selenized light darkens: in dark the tray is `bg_0` and the card `bg_1`, in
  light the tray is `bg_1` and the card `bg_0`. The cards sit 20 px in from every side of the tray. The
  list draws no scrollbar; an end of it fades into the tray while cards are hidden past it, as the board's
  own sides fade while columns are. A column's footer (Add Task, Show All) sits 10 px from the tray's
  edges, wider than the cards, and Add Task is an unfilled dashed slot that takes the card tone on hover,
  so it never reads as a card.
- **Elevation:** three levels, set by what a thing is, never by which component draws it.
  - **0, flat:** part of the page. Rows, lists, text and section heads take no fill and no shadow.
  - **1, raised:** a self-contained thing the builder scans as a unit: a Board card, Factory's glance tiles,
    its Needs you panel and its project cards, and every page-level table or chart (Knowledge's lists, the
    Plan record's tables, each Settings table, Factory's Metrics tables). It takes the card tone
    (`--tendb-color-card`: `bg_1` in dark, `bg_0` in light) and the `lift` shadow (`--tendb-elevation-raised`),
    and no border besides; a Board card wears an edge only while it asks or is open.
  - **2, overlay:** what floats above the page. Menus, popovers, hover cards, tooltips and a card in flight take the `float`
    shadow (`Popover`'s default in `theme.ts`, which they all render through); a drawer and the sidebar sheet
    cast the sheet's own shadow (see Surfaces), and a modal Mantine's.
  - **One raised layer.** Nothing raised sits inside something raised: a table inside a drawer, a modal or a
    card stays flat. Factory's Waiting on others stays outlined and unlit, below Needs you.
  - **Depth means "a thing", never decoration.** The panel tone (`--tendb-color-panel`, `bg_1` in both
    schemes) is not a level: it sets a block inside the content apart without raising it (the composer, a
    diff, an opened Plan row).
  - **Shadows are a scale of three, set once** in `theme.ts` (`Elevation`; `--tendb-shadow-edge|lift|float` and
    `theme.shadows`): `edge` is the content pane's inner shade, the subtlest (the frame's edge, a scroll edge);
    `lift` a small step up (raised things, sticky bars, docked cards); `float` what floats (menus, popovers,
    modals, a dragged card). A new shadow uses one of them. Not elevations, and left as they are: focus and
    state rings, an outlined badge's `0 0 0 2px`, a state bar drawn as an inset shadow, a hairline drawn as a
    shadow, and the sheets' directional shadow (see Surfaces).
  - **Set once.** The two tokens live in `theme.ts` (`elevationVariables`), and level 1 is
    `<Paper variant="raised">` (`paper.module.css`). A page's table or chart sits in `RaisedPanel`
    (`shell/raised-panel.tsx`), flush with the table drawn transparent (`DataTable`'s
    `backgroundColor="transparent"`, no `withTableBorder`) or `padded` for a chart; a table gets its depth
    from the panel, never from a global `Table` selector. A chart's own filters sit on its panel's top edge,
    a select at the left and a mode at the right (Models' Rigor and Every Effort | Best Value Only), apart
    from the page's toolbar and its section heading. Factory's project cards are accordion items, not
    `Paper`, so their stylesheet reads the same two tokens.
- **Card state:** the card's line says it, with one icon and a few words in the status color (blue running,
  yellow asks you, orange paused or needs a look, red a problem, green passed, dimmed waiting). The card itself
  has no colored border but one: a card that asks the builder something wears a yellow edge, so yellow edges are
  the to-do list. The open card wears a blue one. No fill, no left stripe, no pulsing. A Sessions row follows the
  same colors as a pill: a 1 px yellow ring waits on you, a 1 px red ring stopped on an error, and its one state
  mark sits at the row's right edge.
- **A failure in plain words:** a failed task says what happened and what Retry will do, in one line from
  `failureLine` (`task-state.ts`), the same in the task drawer, in the card's tooltip and on a stopped line's hover card in Factory:
  "The review session stopped without reporting a result. Retry runs the review step again." The line is
  worded from the failure kind the daemon records, and its Retry half from the rule the daemon's retry
  follows, so after a review's rejection at the retry limit it names the earlier step that runs again. A run
  with no kind, or one this build doesn't know, gets a generic line. The card says it in three or four words
  ("Checks keep failing"), and the drawer has the raw reason under its headline. Factory turns it round: a stopped line in a project says
  why it stopped, with Retry and Close Task at its end, and its dot opens a hover card with the plain line and the
  whole reason. A run 10db tried again and gave up on is stopped, not failed: its marks are gray, and red is for a
  failure of a kind 10db doesn't take on.
- **Task drawer:** a side panel over the Board, which stays visible and usable beside it (`SurfaceDrawer`'s
  width). Its head never scrolls and nothing is ever inserted above or into it: the column the card sits in with
  the state's icon and color, the links out (the session it came from, pull request, CI job, Linear), one ⋯ menu,
  the whole title, and four tabs. **Brief**, the default, reads in the order the builder needs it:
  1. where the task stands in the card's own words, one plain sentence on what that means for them, and at most
     one filled button; or, when the task asks something, the question itself with its answers, answered here;
  2. **Try it yourself**, for a task whose app can run: a block on the panel tone, the one part of the Brief that is
     a thing to use. It says what starting takes, then the step the start is on with a bar and the last line it
     printed, then the address with Open App and Stop, or why it didn't start and the end of its output, there until
     the next try. Open in Editor sits beside it while the task's own copy stands. Its button is the filled one only
     when nothing above it is;
  3. **Acceptance criteria**, a list to tick off, a hairline between them: an open ring each, a green check once a
     review accepted it. Each reads by its claim, the detail after it dimmed. A task with none says why they matter
     in one sentence and offers **Suggest Some**, which asks in Chat, and **Write Them**. A suggested list is lines
     with a checkbox, each line editable where it stands, over **Add N Criteria** and Dismiss; it stands here and
     under the answer in Chat until one of them is pressed;
  4. one line for each thing there is to look into (The ask, Waits on, Branch, Reviews, Build report…):
     its name, the short of it, and a chevron. It opens in place. A line with nothing behind it is not drawn, and one
     whose value says it all has no chevron: a branch is its name and a button that copies it.

  **Chat** is what the builder asked about the task and the answers, with a button for each action an answer offers.
  The box to ask in is the drawer's foot on every tab: one line at rest, and while it is used it grows upward with two
  or three suggested questions, the model and Send, so nothing above it moves. Asking opens Chat.

  **Files** is what the builder handed the task, counted on its tab; with none it is an empty state that says a drop or
  a paste works anywhere. A file dropped over another tab lands there, and the drawer turns to it.

  **Activity** is what happened, newest first, one line per event, a repeat folded into a count. Notices are
  lines here, never banners. Every other action, Edit Task among them, is in the ⋯ menu; an action the daemon
  would refuse stays there, disabled, with its reason. Editing takes over the body and the foot, which becomes a
  pinned Cancel / Save Changes bar; leaving it with unsaved changes asks first.

- **Goal line:** the Board has no goal strips and no goal drawer; a goal's detail lives in Factory. Choosing a
  goal in the toolbar's Goal select shows one compact line at the toolbar's left: the status dot, "Idle · 4 in review ·
  1 ready", **Start Ready** and **Open in Factory ›**. With All goals selected nothing shows. A goal is never a
  card in a column: cards are tasks, and the columns stay about tasks. A goal's cards that sit
  together in a column carry the goal's title once, small and dimmed, above the first, except while the Goal
  select shows that goal.
- **Goal status:** a goal says its status once, in a dot and one short word or phrase ("Running", "Waiting on
  Mark Ellis"), with the mechanics (progress, questions and how long they have waited, a lane it waits for,
  open pull requests, news) in a card on hover and the whole verdict as the row's accessible name; the first
  match wins:
  failed (red: a goal task failed and isn't retried), waiting on you (yellow: an open Inbox card on one of its
  tasks), waiting on someone (yellow: a card owned by another person; from phase 3), paused (orange), running
  (blue: a goal task's run is active), shipping (blue: every task is done but a pull request isn't merged),
  idle (gray: some task has run or finished, and nothing runs or waits in the queue, such as "Idle · 4 of 8
  tasks merged · 4 in review"), not started (gray: no task in the goal has ever run, such as "Not started ·
  11 tasks"; the line states a fact, it gives no instruction) and done (green: every task not cancelled is
  done and merged). Gray is queued, idle and not started, so a goal nobody is running is gray, not blue.
  Progress counts merged tasks and in-review tasks apart ("6 of 11 tasks merged · 2 in review"), matching
  the Board's In review column: a task whose pull request is open is in review, never done. Green is only
  for work that has merged: a goal with open pull requests is Shipping, in blue, never green. A goal's
  Decisions are those its own tasks recorded, not every decision in the project.
- **Factory leads with what needs the builder, then each project as a bar:** five figures at a glance (need you, running of the Mac's lanes, pull requests open, merged today, stopped; tiles raised (see Elevation), and a figure of 0 is dimmed); a Needs you panel, raised, the Inbox's own rows in the Inbox's order, six of them and then "N more in the Inbox", a click on one opening its card there; then, apart and unlit, a Waiting on others table naming each question out with someone else by its person and its own words; then Projects, one separated accordion card each (raised, with the `md` radius): chevron, tile, name, a bar split by where the work stands (green merged, blue running, striped blue in review, yellow needs you, `bg_2` waiting, gray stopped), 6 px, and, about 22 px after it, only one small badge for what needs the builder, "1 needs you" (`xs`, light, yellow, sentence case) (`decisions/2026-11-25-factory-leads-with-needs-you-then-projects.md`, `decisions/2026-12-21-the-inbox-holds-decisions-and-factory-shows-the-same-ones.md`). The badge carries what needs the builder; hovering the bar opens a card under it listing each part with work in it, in the bar's order, as its swatch, name and count (tabular figures), which also explains the colors; a project with nothing open says "Idle · nothing open" there, dimmed. An idle project, with nothing that needs the builder, runs or waits, keeps its name readable and dims its bar, so busy projects stand out. A project's bar is on the same column as its goals' bars, 6 px against their 4 px, so it reads as the whole of them. A project that needs the builder or runs work starts open; an idle one is folded. Opened, it holds its goals, then, under "Other tasks", its work in no goal: needs you, running, waiting and failed lines, then one line each for its open pull requests, the runs that couldn't finish (gray) and today's merges, which opens them. Each list is a recessed tray in the card (`--tendb-color-column`, as a Board column) with a hairline between rows, so the rows read as a list and not as loose text. A row is 40 px: an `sm` title, then `xs` columns; colored text only for "Waiting on you" (yellow) and "Failed" (red). The columns shrink with the card and never push the time past its edge; a line with no step under way lets its state take the bar's column, and a cut title or state shows the whole of it in a tooltip. A running line shows Mantine's segmented progress in the bar's column, one `sm` segment per step, done solid blue, the current one blue striped and moving, the rest an empty track, each naming its step in a tooltip, then "Implement 2/3"; its model is in the task's drawer. A stopped line's action is one split button, Retry with Close Task in its menu, with no confirm, or only a ⋯ menu with Close Task where the daemon takes no retry. A task line, a Needs you row and a goal's task open the task's drawer over Factory (the Board's drawer, `?task=` in Factory's link, so Back and a shared link work), with Open on Board for the Board's context. Metrics, a tab beside Live, says how one project's work has gone: one period switch, four raised figures each beside the period before and each opening its list, in no good or bad color, then a short Worth a look (`decisions/2026-12-30-metrics-is-four-figures-and-what-stands-out.md`). Within a project, each goal is
  one row that opens the goal's page: status dot, title with any news as a small dim badge ("3 new"), a small bar,
  the short status and the merged count ("2/5"); its hover card holds only what the row doesn't show. Order: failed,
  waiting on you, waiting on someone, paused, running, shipping, idle, not started, then done goals under one
  collapsed "2 goals done". The project's header, its goals and its task lines share one set of columns (mark,
  title, bar, state, when), so each runs down one edge.
- **A goal's page says each thing once.** Left, a raised panel says where the goal stands: its status, one
  sentence, "4 of 7 merged" over a bar split as the list under it is grouped, then each thing that holds the goal up
  (a stopped task, a question for the builder, a question out with someone) with what the builder can do about it:
  Retry and Close Task, Open Task when the daemon takes no retry, or Answer. Under it, the tasks. Right, one raised
  panel with a hairline between its parts: About This Goal (the objective, three lines and then Show More), Done When
  (the unproven criteria first, four of them, two lines each, then Show All; the mark's tooltip says how it is proven),
  then one line for each thing there is to look into (Matters most, Notes, New, Planned in, Team, Cost), as a task's
  Brief has them. The page's buttons are one height (30 px) on All Goals' line, and Discuss is one button.
- **A task row** on that page is one line of one raised list, a hairline between rows, in this order: Stopped, Needs
  You, In Progress, In Review, Ready, Not Started, Merged. The groups take no headings: each row starts with its
  icon in its color and says its few words. It holds the name the task's Board card has, in the text color, the
  card's own few words, the pull request as an icon and a short age ("13d"), each on its own edge down the list;
  where the list is narrow the name wraps and those few words go under it. Merged rows, a name and an age, dimmed, are
  behind one "2 merged" line while other work is open. A row opens the task's drawer over the page, where every
  action is.
- **Content width:** a view's content grows to one of two widths, then centres in the content area: **Reading**
  (720 px) for prose and conversation (a session, the Inbox's card, a Plan's record, the Workbench setup) and
  **Page** (1080 px) for pages of rows, tables and figures (Factory, Settings, Knowledge). A workspace whose
  content is the work (the Board, an open Workbench pass) takes neither and fills the window. A view says
  `<Container size={ContentWidth.Page}>`; the widths are set once, in `shell/content-width.ts`, which the theme
  maps onto Mantine's `Container`, and a flex column that can't be a `Container` reads the same map.
- **Radius:** `md` everywhere.
- **Motion:** short eases, 150–200 ms, of opacity, color or shadow, for what appears as a side effect
  (an edge fade, a hint, a scroll shadow) and for drag feedback (the column a card would land in).
  Nothing moves for decoration.
- **Nudges:** a model's suggestion beside an input (Plan's fast-model nudges) is a `Button variant="subtle"
  size="xs"` with a Tabler `sparkles` icon and an × to dismiss, at most two at once; never a badge or a color. A
  suggestion built by rules (Sessions' Start from) is not a nudge: it shows its source's icon, with no sparkles and
  no ×.
- **Fills:** the `bg_1` raised panel is the builder's own message. Code, command output, banners and read-only
  lines sit on `bg_0` with a 1 px `bg_2` border.
- **Diffs:** colored text on `bg_1`, changed words on `bg_2`, no tinted rows, and 10db's own gutter per hunk.
- **Agent output** renders as markdown through one component, by
  `docs/architecture/decisions/2026-11-13-agent-output-renders-as-hardened-markdown.md`, with a Selenized Shiki
  theme for code. **Tool calls** are rows, not cards; cards stay for what the builder answers.
- **Keys:** ⌘↩ sends in every composer; on Sessions, ⌘T (anywhere), ⌘W, ⌘⇧T, ⌘1–9, ⌘⇧[ ], ⌃Tab, ⌘J, ⌘⇧D (Changes) and Esc. A session's work bar answers 1 (Here) and 2 (On a New Branch).
- **Teaching:** a page never opens with an intro block or a standing banner. It says what it is for in its
  byline; why and how live in a guide (`PageGuide`, `apps/desktop/src/shell/page-guide.tsx`), a centred modal
  the builder opens from the byline, the page's empty state or a hover card, and that never opens by itself.
  A guide is one sentence, up to three numbered steps each with a still of the real interface built from the
  app's own components, and one line on scope; it fits 1200 × 800 without scrolling and holds no links out.
  An empty state teaches the first time: its action, then the guide as its second button. A control whose
  options lead to different outcomes gets one hover card on its label or column header (`HelpHint` with
  `options`), never one per option: a bold title, one line per option with a small still where it helps, and
  the guide as its last line. It opens after 300 ms, on focus and on a tap.
- **Alerts:** an `Alert` is for something the builder must act on, such as a missing tool or a
  refused key. A condition that clears on its own, such as a rate-limited sync, is a dimmed
  `xs` line with an icon in the header of the view it affects.
- **Startup screen:** until the daemon first answers, the window is the 10db wordmark at about 760 px on a 1440 px
  window (scaling with it): "10" solid and "db" in cyan, an outline that traces while 10db starts and fills on the
  first answer, with one quiet line under it naming the step. A Show Steps text button opens the boot list in place
  (each step with its time, kept for next time). After 4 s it says it is taking longer and keeps trying, with Details;
  when the daemon exited the outline turns red and still, the reason shows and Try Again and Open Log offer the way
  on; after a self-update relaunch it says it is installing the update. Reduced motion stops the trace and nothing else
  (`apps/desktop/src/startup/AGENTS.md`).
- **Lost daemon connection:** one quiet pill in the title row, before the view's actions, on every view
  (`shell/reconnecting-indicator.tsx`): a gray light `Badge` with a yellow dot and "Reconnecting…", shown only after
  5 s without the daemon so a restart doesn't flash it, and "Reconnecting · 3m" from two minutes on. Its hover card
  says work keeps running and when the connection was lost. Nothing is drawn while connected, and nothing moves
  when it shows: no banner over the content and no icon in the rail.
- **Copy:** Title Case for buttons, menu items and the names of things, such as flows and columns
  ("Create Task", "Start Ready Tasks", "Quick"); sentence case for labels, descriptions and messages.
  A button or menu item never ends in "…", even when it opens a dialog; "…" is for work in progress
  ("Closing the pass…") and placeholders.
  Say what happened and what to do next.
- **Panel lists:** every panel's list is drawn alike. Its head is full width, edge to edge with the rows: a
  search (`PanelSearch`, `shell/panel-search.tsx`) on the switch's darker track tone with no border, 12 px above
  the first row. The body pads 12 px at its sides, so with a row's own 12 px a row's content starts 24 px
  in, under the head's title and where a view without a panel starts its title. Rows are rounded, 12 px in
  from their edges, half a step up under the pointer and a full step
  when selected (`--panel-row-hover`, `--panel-row-selected`, set on the panel's body); two-line rows (the Inbox,
  the Workbench's pages) part with a hairline inset by the row's padding, which goes beside a filled row. A row's
  own controls (Dismiss, ⋯) show on hover and on the selected row.
- **⋯ menus:** a ⋯ that sits with buttons in a bar (a goal's actions, a pass's actions bar, a Radar topic's
  controls) is an outline (`default`) icon button at those buttons' height, so it reads as one of the bar's
  controls and is easy to find; a row's own ⋯ stays `subtle`, as there is one per row.
- **Create buttons:** a button that makes a new thing in a list (Add Page, Add Task) is `CreateButton`
  (`shell/create-button.tsx`): a dashed slot with a + tile and the thing's name. Hovered, it fills, its border
  firms up and its + turns primary; pressed, it sinks a pixel. Never restyle a `Button` with a dashed border by hand.
- **Empty states:** a place with nothing to show yet is `EmptyState` (`shell/empty-state.tsx`): a dashed box with a
  gray icon in a circle, a short title, one dimmed line on why, and, when something fills it, that action as a
  light `Button` with an icon. The action is never a link inside the sentence.
- **Segmented controls:** every `SegmentedControl` takes one look from the theme (`segmented-control.module.css`):
  a track in the window's base tone, an indicator one tone up, dimmed labels and a bright, semibold active one,
  so the choice reads as a control on any surface. It is only for a value: a setting, a table cell or a chart's
  mode. It never moves between pages or tabs; those are underlined tabs in the page's `PageIntro` toolbar (Models'
  Language Models | Decision Models, kept in the address).
- **Buttons:** one filled primary per group. A standalone secondary action is `variant="default"`
  (bordered, neutral); `subtle` only inside dense rows and menus; never `outline` beside a filled
  primary, where its colored border competes with it. Buttons side by side or stacked are never a mix of
  bordered and borderless: a borderless one's padding is unseen, so its text sits out of line.
- **Badges in a row or a column share one variant.** On a raised panel that is `outline`: `light` fills with
  the panel's own bg_1 in the dark scheme, so only its indented text shows. A filled one may mark what is new.
- **Counts:** a label never carries its count in parentheses ("Start Pass (2)", "Archived (3)"). A count
  of what is already on screen, such as the pills just picked, is left out. A count of what is hidden or
  waiting is a `CountBadge` (`apps/desktop/src/shell/count-badge.tsx`) in the control's `rightSection`, or
  beside the label in a control that has none; a row with a line of its own says it in words there ("4
  goals"). See `docs/architecture/decisions/2026-11-11-a-label-never-carries-its-count.md`. The Sessions badge
  counts the sessions that need the builder: Needs you and Stopped by an error, and Ready once M6 brings it.
  A count is a small pill no taller than its label's text, in the sidebar, on rows, tabs and in buttons (the
  Inbox's switch is the exception, below). It is muted
  (`tone` neutral, the default) and blue (`tone="attention"`) only when it means something needs the builder:
  Inbox's Open state, the Sessions and Workbench needs-you counts. The Inbox's Open count is the daemon's (the
  rows `GET /inbox/page` counts with no filter), and a filter or a search on the list never changes it
  (`decisions/2026-11-17-the-daemon-groups-inbox-rows-in-its-code-and-the-browser-groups-nothing.md`).
- **Inbox rows:** a row is two lines at a fixed height (64 px): the title, `×n` for rows that stand for several
  cards and the age; then the project and the first line of the body. A row carries no kind tag or icon: nearly
  every row would wear the same one, and the content's meta line names the kind. A hairline inset by the row's
  padding parts each row from the next and goes beside the hovered or selected row; there are no stripes, and the
  list has no scrollbar. The selected row's fill is its only mark: a focused row draws no outline. A flag's row
  offers Dismiss on hover, over the row's end, and `e` dismisses the selected one. The list keeps one row selected
  and its content is drawn beside the panel. The panel's head is the switch (Open, Waiting and Resolved), then the
  search, which searches the state chosen; only Open and Waiting carry a count, a plain dim number beside the
  label rather than a pill, since the segment already frames it. A notice, which asks nothing, is not in the
  Inbox: it is a row of the Factory's Activity drawer (the history button at its tabs' right), the same two lines
  with an orange warning icon for a warning, opening in a drawer with no answer and no Dismiss.
- **Inbox content:** the selected card opens with its title (16 / 600) on a line of its own and one dim meta line
  under it: the kind's icon and name, the project, how many identical cards and how long ago (`card-header.tsx`).
  Its text keeps the Reading width (see Content width). Every card the builder answers ends in one bar held at the
  foot of the content, a hairline above (`card-actions.tsx`), so its answers stay in one place however long the card
  is: on the left the ways out as default buttons (View Task, which opens the task's drawer over the Inbox, Open
  Session, Open on GitHub, Full Diff), on the right the answers with one filled primary, and the answer's error on a
  line over them. Over the answers is one line to ask about the card (`card-ask.tsx`), which grows upward while it is
  used; the question and its answer end the card's own text, as words alone, in the page's scroll. Send Back turns the bar into a composer: a required note grows up out of the bar, focused, with
  Cancel and Send It Back ⌘↵, and Esc cancels. 10db's own cards and a pass's pages keep their buttons in their
  flow. A field's label
  never says "(optional)": the placeholder says Optional.
- **Page header:** a page has one header, the frame's title row (`TitleRow`,
  `apps/desktop/src/shell/title-row.tsx`), at the top of the content column on the content's own tone: the title
  at 14 px / 600, then status at the right. A page's title row holds only its title, the project's badge
  (`shell/scope-badge.tsx`) on a page that shows one project, and status: the frame's global indicators and a
  view's own app-state pills or dim condition line (Factory's Mac Busy). No button,
  select, filter, tab, view switch, refresh or help: those are the page's and sit in `PageIntro` (Board's Goal
  and New Task, Factory's Live | Metrics, Activity and project select, Knowledge's and Evals' tabs and New X).
  The one button the frame puts there is the update's, in the window's top right corner on every view
  (`shell/update-button.tsx`): Update while a build waits to be asked for or an update failed, a pill while one
  is under way, and a dismissable "Updated to <commit>" after the restart. With nothing to say it draws nothing.
  A workspace is the exception: in a session, an open Workbench pass, a Workbench page and a Plan record the
  title is the object (it can be the switcher, as a session's is) and its few verbs sit beside it (28 px
  controls, `default` or one `primary`, then ⋯). Nothing in the content repeats the title: no second title or
  byline that names the same thing and no heading larger than the title. Under it, at the top of the content,
  `PageIntro` (`apps/desktop/src/shell/page-intro.tsx`) holds at most one dim byline (13 px, one line, about 90
  characters) that may end in a quiet "How X works" link to the page's guide, and the page's controls at the
  right: page-level selects, then utilities as icons, then its one primary action. With tabs (`PageTabs`,
  underlined, on the left) the controls sit on the tabs' row instead, over one hairline under the whole row, each at
  `size={ControlSize.Toolbar}`: 26 px with 12 px type, shorter than the 36 px tabs and centred on their text.
  A part that is absent takes no space. The type scale under the title: in-content section heads 14 / 600, card and row titles
  14 / 500, a drawer's title 16 / 600, body 14, meta 12. A split view's pane may have a 13 px / 600 label row with
  its own actions. Workspaces, where the content is the work, keep compact headers of their own: an open Workbench pass.
  Sessions' title row is the frame's: the session's title, which is the switcher (the title and a ⌄ as one quiet
  button that opens the session menu and takes the row up to ⋯) and ⋯, which holds the rest: rename, Plan Tasks, Second
  Opinion, Open in Terminal. What the builder acts on sits by the message box. In it: Attach, the mic, the model and the
  access chip (Sandboxed, Full Access) on the left; the context ring, then Stop or Send on the right. Under it, one thin
  dim line: the branch, the pull request while it has one, the change count ("+41 −6", which opens Changes) and the next
  git step, the page's one small filled button (Commit, Open Pull Request, Checks 3 of 9, Merge, Resolve Conflicts).
  A refusal shows just over the box. The composer lists no keys. The panel lists sessions by project, one 32 px row each: its title and one
  mark, with no place icon (where it works is the strip's line). A fresh tab reads New Session, with a +, in the
  create button's dashed slot and no ×; a fresh tab whose project is gone is dropped, and a removed project's
  sessions group under "Removed project". A project is a folder row as tall and wide as a session row, open or closed
  with no chevron or count, dim while folded; its sessions sit indented under its name. The fold is kept per window,
  and a folded group still shows the selected session. The switcher lists sessions, not fresh tabs, and
  there is no tab strip. A session reads freely, and the
  first time it goes to change files a bar above the composer asks **Here, on `<branch>`** or **On a New
  Branch**; Changes opens as a drawer from the right.
- **Surfaces:** the frame is the bar (the top 44 px, carrying the traffic lights, the sidebar button and each
  column's head) and the rail down the left, one `bg1` surface with no line between them. The section's panel and
  the content sit together in one rounded box (10 px corners) under the bar, 4 px short of the window's right and
  bottom edges; its edge is one 1 px `bg2` hairline and one faint 3 px inner shade, and inside it the panel is half
  way from `bg1` to `bg0` and the content `bg0`, divided by a hairline
  (`docs/architecture/decisions/2026-11-19-the-content-sits-in-a-rounded-box.md`). Nothing else on the frame
  casts a shadow: sheets (the sidebar over the content in a narrow window) and drawers do, and a conversation's
  header or the title row takes a 1 px hairline while content scrolls under it. Cards on the content do not wear a
  border and a shadow as well. A control sits on `bg1` in both schemes (`theme.ts`).
- **Drawers:** one slide-out kind, `SurfaceDrawer` (`apps/desktop/src/shell/surface-drawer.tsx`), from the
  content's right edge, inside the box: half the column, 480 to 760 px, all of it under 640 px, in the
  content's tone with a 1 px `bg2` left edge and the sidebar sheet's shadow cast left onto the view, 24 px insets, no eyebrow and a 16 px / 600 title. It slides in over 150 ms (at once with reduced motion), is not modal, and closes with
  Esc inside it or its ×.
- **Loading:** a page draws its header first, since the title and byline are known before the data. After 300 ms
  of waiting, quiet placeholder rows in the shape of what is coming take the content's place
  (`PageLoading`, `apps/desktop/src/shell/page-loading.tsx`: a list, cards or transcript lines), pulsing
  gently, and no wider than 720 px. A page never shows a lone spinner as its whole content; a spinner
  stays inside a button or a row. A page that is not rows draws its own shape after the same delay
  (`useLoadingDelayElapsed`): the Board draws its row of column outlines (`BoardSkeleton`,
  `apps/desktop/src/views/board/board-skeleton.tsx`) at the loaded columns' widths, narrow rails and open columns
  with a few card placeholders, from the saved collapsed state, so the page keeps its shape when the data arrives.
- **Picking several from a list that is bounded** (a project's pages, which the builder reads whole) is tickable
  rows, each a checkbox named by the item, with its detail on the same line and why it can't be picked under it
  (`views/workbench/page-list.tsx`).
- **Picking several from a list that grows without bound** is one searchable `MultiSelect`: each option shows what tells
  it apart (a route, when it last changed), an option that can't be picked stays in the list, disabled, with
  the reason under it, and the pills show what is picked. A list that grows never gets a column of checkboxes under a separate
  filter box.
- **Checks** mark the chosen row on the right, in `Select`, `MultiSelect`, `Combobox` and `Menu` alike.
- **Forms:** textareas autosize and start small (one or two rows). The actions sit `xl` below the last
  field. A field's error goes on the field; a submit's error goes beside its submit button, never
  above the form where it can be scrolled away.
- **Modals:** the buttons sit at the right, 40 px below the content, in every modal: `ModalActions`
  (`apps/desktop/src/shell/modal-actions.tsx`) sets the distance, so a modal never spaces its own buttons. A long
  form uses `FormModal`, whose header and footer of actions stay put while its body scrolls, at the same distance.
  A modal is as wide as its content reads well: 440 px for a question, about 520 for steps or a short form.
- **Navigation:** the sidebar's rail holds the sections, global ones above the project's, with Settings at the
  foot. It is labelled (200 px) and ⇧⌘S switches it to icons only (76 px, each name in a tooltip), remembered. The
  active row fills with `bg2`; hover is half of it. The project is a row of its tile and name (a tile alone when
  icons only). A section with a list has a panel beside the rail (340 px, dragged between 240 and 480) (Settings' sections, the Inbox's rows and, while a
  pass is open, the Workbench's queue: the Workbench has a panel only then), whose head
  is the sidebar's top row with the section's name and controls. From 1000 px both show and ⌘\, a click on the
  open section's rail item or the head's button hides the panel. From 640 px the rail is icons only and ⇧⌘S opens the
  labelled sidebar over the content, ⌘\ the panel beside the icons; under 640 px the sidebar folds and the toggle
  beside the traffic lights opens it. The title row sits at the top of the content, level with the traffic lights,
  44 px tall. When the panel is not shown, the Workbench's queue becomes a strip across the top of the content,
  and the title row names the open page.
- **Tooltips:** the bright ink on the base tone in both schemes, 12 px and tight (`theme.ts`); a view never styles
  its own. A view with unsaved edits asks before anything discards them (`shell/unsaved-guard.tsx`).
- **Scope follows the question, not the screen**
  (`docs/architecture/decisions/2026-11-09-scope-follows-the-question.md`). A view that answers "what needs
  me?" or "what is running, and on what?" is global: the Inbox and Factory. They show every project and
  narrow by a visible project filter, never by the project chosen elsewhere. A view of how one repo's work
  is shaped belongs to a project: Board, Plan, Knowledge and the project's settings. Sessions is global too:
  its panel lists sessions across projects, each under its own. The sidebar reads in that order: Inbox, Factory and Sessions; then a "Project" label over the project switcher and that project's Board,
  Plan, Knowledge and Project Settings; then app-wide Settings at the foot. The Settings sidebar keeps the
  same order (Back to Board, the project's sections, then the app-wide ones), one scope at a time: a "This
  Project" / "All Projects" switch under Back to Board picks which half the sections list shows, under subheads,
  so the list fits 1280×720.
- **Tables:** the identifying column (a name, a title) takes the spare width; numeric columns are
  right-aligned. A status is dimmed text after the
  name, never a pill, in a dense list. Violet marks a role's pick in Settings › Models; orange stays
  paused.
- **Phone widths:** every view works at 360 to 430 px, where the phone's app shows it
  (`docs/architecture/decisions/2026-12-26-the-phone-does-what-the-window-does.md`). It lays itself out by its own width
  with a container query, not by the window's. Words wrap and are never cut: there is no tooltip to say the rest. A
  field goes under its label, a page's controls under its byline, and a table's row becomes a card (`RecordTable`, or
  `StackingTable` for one written by hand). What only a finger changes (taller rows, a ⋯ that is always there, no
  "drop it here") hangs on `useFrameSlots().listFirst` or `@media (hover: none)`.
- **Accessibility:** the builder is the only user, so accessibility is not work unless they ask. jsx-a11y lint
  still runs; no axe checks are added, and an existing one that blocks a change may go.
