# apps/desktop/src/shell

The window's frame and the parts every view shares. Design: `DESIGN.md` (Navigation, Page header, Surfaces,
Drawers), spec `~/Agents/notes/10db/specs/2026-11-17-10db-app-shell-design.md`.

- `ShowAllFold` (`show-all-fold.tsx`) is every Show All: long text cut at `maxHeight`, folded only when it would
  hide about three lines or more, so text a little past the cut shows whole and Show All always reveals something.
- `StatTile` (`stat-tile.tsx`) is one raised figure: a count (a dash when there is none to count), an optional note,
  and a mark with its label, a button when it is given `onOpen`. Factory's `GlanceTiles` and Metrics are made of it.
- `WhereWorkRuns` (`where-work-runs.tsx`) is the one line that says, before tasks are made, where they will run
  (separate copies or Your Folder) and how they land (pull requests, commits on the base branch, or in Your Folder
  the branch you have out), from the project's `workspaceMode`, `delivery` and `baseBranch`. Accept Plan and New
  Task draw it. It states the project's default; a task's placement rules can still give it a separate copy.
- `AppFrame` (`app-frame.tsx`, `app-frame.module.css`) is the frame: one bar across the top 44 px and the rail down
  the left, one surface on bg1 with no line between them, round a rounded content box
  (`decisions/2026-11-19-the-content-sits-in-a-rounded-box.md`). The bar holds the traffic lights, the sidebar
  button, the panel's head and the content's title row (`decisions/2026-11-18-the-window-has-one-bar-and-one-sidebar-button.md`).
  The box holds the panel column and the content, starts at the rail column's edge under the bar (a gutter in from
  the window where there is no rail column) and stops a 4 px gutter (`--shell-gutter`, `GUTTER`) short of the
  window's right and bottom. Its edge is `.boxEdge`, drawn over it and never taking a press: one hairline on its
  outline and one faint 3 px inner shade, in a darker shade of the content's tone, inside all four edges. A view
  never draws its own edge shade. Inside, the panel's body is half way from bg1 to bg0 and the content bg0, divided
  by the panel's hairline; a column's hairline crosses the bar as a short divider centred in it, 12 px clear above
  and below (`--shell-bar-divider-inset`), for the labelled rail and the panel. Sheets draw their own edges and
  stand over the box. The traffic lights sit at y 20, centred on the bar with the button in the installed app.
  Lists in the panel and the rail scroll without a scrollbar. The rail's foot holds the agent downloads' status (one icon for all of them), the host
  switcher in the app (`hosts/host-switcher.tsx`, right above Settings, naming the shown Mac, This Mac included) and Settings; the theme and keep-awake are set in Settings › App. The window never scrolls; the content is exactly
  the window's height less the bar and the gutter and scrolls inside it, and it is its own stacking context so a
  sheet always stands over it.
  Rail widths (200 labelled, 60 icons only) and the title row's height (44 px) are constants there.
- The frame draws one part of the title row itself: `ReconnectingIndicator` (`reconnecting-indicator.tsx`), the
  only sign that the daemon is unreachable, a pill with a yellow dot shown 5 s into an outage (with the minutes from
  two minutes on) and a hover card saying work keeps running. The title host (`.titleHost`) is `display: contents`,
  so a view's parts are the row's own flex items; the pill takes `order: 1`, the sharing icon `order: 2` and
  `TitleRow`'s actions (`data-title-actions`) `order: 3`, so both land between the spacer and the actions and nothing else moves when it
  shows. This Mac's card has no reconnect button: the provider already retries every second. On a host the pill and card name it and
  the card offers Retry and Use This Mac.
- `UpdateButton` (`update-button.tsx`, `decisions/2026-12-08-an-update-waits-behind-a-button.md`) is the title
  row's last part (`order: 4`, past the view's actions), so it is the window's top right corner on every view;
  `AppLayout` draws it over First Run too. It draws only with something to say, so the actions move left when it
  appears. It takes the row's free space (`margin-left: auto`) only when the sharing icon is absent
  (`[data-sharing] ~ [data-update]`). A resting pointer does not open its card (`resting-pointer.ts`). A window
  showing another Mac names that Mac. The startup and version mismatch screens have no usable daemon client and
  draw none.
- `SharingIndicator` (`sharing-indicator.tsx`) is the frame's other part of the title row: a phone icon (what
  sharing is for today) just before the view's actions (`order: 2`; the actions come after it, where a click leaves
  the pointer, so the card never opens under a resting pointer over the page), shown whenever Tailscale is there to
  read (`steps.length > 0`): green when shared, orange when paused, grey otherwise, its name `Remote access: <state>`.
  A window showing another Mac (`useRemoteHost()`) draws none: its switch would cut the window off.
  It stays in place in every state, so nothing moves when sharing changes; sharing never draws in the rail. Its hover
  card (a group named Remote access; opened by a hover, a tap or keyboard focus; kept mounted, so a pending Turn on
  Tailscale and its error survive the pointer leaving; the Pair a Device dialog sits beside the card, not in it,
  because a closed card hides its portals too) says what sharing gets the builder in
  each state, lists the paired devices once shared, offers Pair a phone (the Pair a Device dialog), holds the switch
  (`useSetSharing`, disabled with the step it waits on), Turn on Tailscale when the connected step failed
  (`POST /sharing/connect`, the CLI's words on a refusal) and a Settings link to Remote Access. It shows no address:
  on a device that isn't paired the address opens only the Not paired page, so the card offers pairing instead. Where a view draws no
  actions and no update shows, the icon is the row's end, right under the × of a drawer, which sits on the top edge. When the drawer leaves, the browser reports the still pointer as entering the icon, so the icon's
  wrapper stops `mouseenter` and `mousemove` at the place of the last pointer event seen outside it
  (`resting-pointer.ts`); the card opens once the pointer really moves on the icon, or arrives from elsewhere.
- The panel column and the content are a Mantine `Splitter`: the panel's hairline is the handle, and the builder
  drags the panel between 240 and 480 px (340 until dragged, and again on a double-click of the handle; `PANEL_WIDTH` and its bounds in `shell-layout.ts`).
  One width for every section, remembered (`panel-width.ts`, `tendb.shell.panelWidth`); a sheet takes it too.
  Only a panel column takes the pane's room: otherwise the pane is `display: contents`, and the handle is hidden.
- What the frame draws is a pure function of the window's width band, whether the section has a panel, the labels
  preference and which sheet is open (`shellLayout` in `shell-layout.ts`; bands at 1000
  and 640 px). The window's width, not a container's, decides it (`useShellBand`), because the frame decides what
  its content gets. The labels preference is remembered (`sidebar-labels.ts`, `tendb.shell.labels`).
- One sidebar button ("Toggle sidebar", y 8, on every section: x 88 beside the lights, or ending the rail's part of the bar over a labelled rail column, its icon level with the counts) does what ⇧⌘S does: it flips
  labels and icons when wide and opens the whole sidebar as a sheet otherwise. The bar's text starts at 128 px or
  later (`BAR_START`): the title row's padding and the panel head's `--shell-bar-start` clear the lights and the
  button where the rail is narrower than them. A wide window always draws a section's panel as a column, resized
  but never hidden; ⌘\ opens and closes the panel's sheet only where the window is not wide. A rail item is a plain
  link, the open section's too. Esc, a click on the backdrop, or moving anywhere closes a sheet.
- The rail is `rail.tsx` over `rail-items.ts` (`RAIL_ITEMS`, one flat list with no group type; a route maps to its
  section with `railSectionForPath`) and draws labelled or icons only from `RailModeContext` (`rail-mode.ts`), which the
  project row and the download status read. `rail-badges.tsx` draws the counts. `factory-status.tsx` is the Factory row's status dot (`GET /status`, refetched on `status.changed`, never polled), in the row's count slot so nothing moves when it shows: amber from load level 1 (very busy, a hold near), orange while 10db holds new work for the load or any other status line, nothing otherwise. Its hovercard (`role="tooltip"`, so it describes the link) says in plain words what is happening, the busiest things by name where the daemon sends them, and that a hold ends by itself; it asks the builder nothing. The rail's foot has no status bar.

## Drawing into the frame

A view never renders the frame's parts; it draws into slots (`frame-slots.ts`, read with `useFrameSlots`) while it
is mounted:

- `SaveBar` (`save-bar.tsx`): the sticky bar under a settings page, shown only while it has something to say: "Unsaved changes" (or the last save's refusal) with Discard and Save, then "Saved" for a moment.
- `TitleRow` (`title-row.tsx`): the title, an optional `switcher`, a dim `meta` line and `actions` at the right.
  The row's box and the space between its parts carry `data-tauri-drag-region`; a control a view puts in never
  does. A view with no title passes `title={null}` (Sessions draws its tab strip as the switcher; Settings, the Inbox and the Workbench have a panel; the Workbench's only while a pass is open).
  `lines` (1 or 2) is how many lines a long title takes before it is cut; two reads whole at a narrow width.
- `RecordTable` (`record-table.tsx`) is the one way to draw a `mantine-datatable`: where it is narrow each row is a card,
  its first column on top and the others under their column's name (`columnHeader`'s label, else a string title). A
  table written by hand goes in `StackingTable` and marks its cells `data-lead` or `data-label` itself.
- `Panel` (`panel.tsx`): a section's list, with a 44 px head (its `title` and `controls`), its part of the bar. Its body sets the rows' tones, `--panel-row-hover`, `--panel-row-selected` and `--panel-row-hairline`, which every panel list reads (with a fallback outside a panel). A panel's search is `PanelSearch` (`panel-search.tsx`), and a list's create button is `CreateButton` (`create-button.tsx`). Mounting it is what tells the frame the section has a panel (`registerPanel`); unmounting withdraws it.
  A pick in a panel's list that changes no route (a row selected, a search change) calls `closeSheet()` from
  `useFrameSlots()`, since a sheet closes on its own only when the pathname changes.
- `FrameSlots.panelShown` says whether the frame draws the panel now: a column, or the open sheet. A view that draws
  something in the panel when it is shown and elsewhere when it is not (the Workbench's queue: the panel's body, else a
  strip across the content; the pass's name and menu: the panel's head, else the title row) reads it, and draws the
  thing once.
- `RenderLayout` (the screen frame) has a panel host only while a section registers a panel.
- `PageIntro` (`page-intro.tsx`): not a slot, but the top of a view's content: an optional one-line byline (13 px, a
  sentence) ending in an optional `GuideLink`, and the view's `actions` at its right; with `PageTabs` the actions
  move to the tabs' row, which draws one hairline under the whole row for the tabs' underline to sit on. Every control beside tabs
  takes `size={ControlSize.Toolbar}` (`control-size.ts`, drawn by `theme.ts` for Button, ActionIcon and Input): 26 px
  with 12 px type, centred on the tabs' text, clear of the hairline. A view
  that lays its own row out passes `toolbar`. A page has one header, the title row; the content never repeats
  it. The title row holds the title, `ScopeBadge` (`scope-badge.tsx`, the project a page shows) and status, never
  a page's controls (DESIGN.md, Page header). Nothing is drawn when every part is absent.
- `PageGuide` (`page-guide.tsx`): the modal that teaches how a page works, opened only by the builder through the
  `GuideOpener` of `usePageGuide(title)` (a byline link, an empty state's button, a hover card's last line): a lead
  sentence, up to three numbered steps with inert stills, an optional example, one scope line and Got It.
- A host is null until the frame has mounted it, so a view draws nothing on its first pass. Outside a frame
  (a view rendered alone) every host is null and nothing is drawn.
- Views lay out by their container's width (`useElementSize` on their own root), not the window's: the rail and
  panel take some of the window.

- `CountBadge` (`count-badge.tsx`): a count in the rail and lists; `cap` shows `cap+` above that number.
- `RenderLayout` (`screens/render-layout.tsx`), the layout a Plan screen frame renders in place of the shell,
  provides title-row slots too, so a view that draws a `TitleRow` still draws it there.
- Settings' scope switch is styled in `views/settings/settings-nav.module.css`.
- The tooltip theme (bright ink on the base tone, 12 px, tight) is in `theme.ts`, not per use.

## Unsaved edits

`unsaved-guard.tsx`: a view with edits in progress reports them with `useReportUnsaved(dirty)`. A route change
(rail item, link, back) is then held by the router until the builder answers "discard your changes?"; a change
that stays on the same route (another card, another project) goes through `attempt()` from `useUnsavedGuard`.
The guard keeps one report per view (`dirty-reporters.ts`), so one view saving never clears another's.

## Drawers

`SurfaceDrawer` (`surface-drawer.tsx`) is the one slide-out: it draws into the frame's drawer layer over the
content column (the nearest positioned box when drawn without a frame), 480 to 760 px wide and the whole surface under
640 px. It is not modal (`role=dialog`, `aria-modal=false`, no overlay); focus moves in on opening and back on
closing; Esc with focus inside or fallen to the page (a pick that saves redraws its control), or ×, closes it. A press on
the content beside it closes it too, except on an element marked `data-keeps-drawer` (a row or button that opens a
drawer, which swaps or closes its own) or outside the content box (menus, dialogs, the sidebar). A drawer the
builder works beside (a chat, a log) or that holds typing nothing else saves passes `closeOnClickOutside={false}`
and says which. With `showing` (what it shows, such as a record id), focus lost when its body redraws under a link comes back to it, so Esc still closes it. A `title` heads it on the top edge; `pinned` is what stays under that edge while the body scrolls (a task's title and tabs); the body wears `EdgeShadows`, so what scrolls under them is shaded (a `fill` body's own panes do that themselves); a `footer` is a bar pinned to its bottom edge, below the scrolling body, for its actions (the area and hazard drawers' Cancel and Save). Use it for every side panel (Changes, an Inbox item, a Board
task); never Mantine's `Drawer`.

## Tests

jsdom has no layout, so a component that draws into the frame or measures itself is tested with the helpers in
`src/test/`:

- `frame.tsx`: `FrameSlots` wraps a component with a title row, a panel and a drawer layer.
- `RaisedPanel` (`raised-panel.tsx`) is the page-level surface of level 1 (DESIGN.md, Elevation): a
  `<Paper variant="raised">`, flush and clipped for a table drawn transparent inside it, `padded` for a chart.
  The variant itself is drawn by `paper.module.css` from `theme.ts`'s two elevation tokens.
- `scroll-edges.tsx`: `ScrollPane` (a pane that scrolls its own content) and `EdgeShadows`, a faint inner shadow (4 px, the `edge` level's shade, `SCROLL_EDGE_SHADE`, which `form-modal.tsx`'s header and footer shadows share) on the top or bottom edge shown only while content is hidden past it (`useHiddenEdges`); A board column's list and a conversation fade their ends instead, with `ScrollArea`'s `scrollFade`: it masks the content, so it needs no surface colour.
- `app-status-mark.tsx` draws a project's app mark from `GET /app-status` (refetched on `onboarding.changed`) in the project
  switcher's row, its dropdown rows and, with the rail on icons, on the tile, only while the app is being set up: a
  progress ring, named in a tooltip. A failed setup shows only on the Workbench's start page, so a builder who never
  uses the Workbench is not told their app is broken; an app that works, or no app, shows nothing. The New Project modal keeps open after Create as the
  checklist (`views/onboarding/AGENTS.md`).
