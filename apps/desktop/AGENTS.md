# apps/desktop

- `daemon/linear-queries.ts` sends a Linear personal key directly to the builder's daemon. Only the
  public connection metadata belongs in the query cache. Never cache a key as mutation variables.
  Settings events invalidate every project's connection list because the saved keys are shared.

The 10db window: React 19 + Mantine 9 UI built by Vite, inside a Tauri 2 shell (`src-tauri/`).
The UI never touches the database; it talks to the daemon over loopback HTTP and WebSocket. The daemon's share listener, behind `tailscale serve`, is for other devices'
tokens; the app still uses the main listener.

- Daemon calls go through `src/daemon/client.ts` (Hono typed client over `AppType`). Never
  hand-write a fetch to the daemon. Parse every response with its `@10db/contracts` schema via `readJson`.
- The UI gets its daemon connection from `DaemonProvider` (Tauri `daemon_connection`, which answers this Mac's
  daemon or the selected host, `src/hosts/AGENTS.md`; or `VITE_DAEMON_URL`/`VITE_DAEMON_TOKEN` in the browser); it
  also polls `/health` and owns the connecting (the startup screen, `src/startup/AGENTS.md`), reconnecting and
  version-mismatch states. A page coming back (`visibilitychange` to visible, `pageshow`, `online`,
  `focus`) asks at once rather than waiting on a timer the browser held, one attempt at a time. Use `useDaemon()`
  and the hooks in `src/daemon/queries.ts`.
- One event stream (`useEventStream`) invalidates queries by entity type (`INVALIDATIONS`). Don't poll lists. An
  event sent once per tool call (`session.activity`, `session.context`) names only what it changes
  (`PER_CALL_INVALIDATIONS`), never a task or goal list: the daemon builds those on its main thread. An event's
  invalidations are held for a fixed window (`invalidation-batch.ts`, 750 ms) and merged, so a burst reads each list
  once; a builder's own action shows at once because its mutation invalidates itself, not through the stream. TanStack
  Query restarts a read only for a query with data, so the app's `DaemonQueryClient` (`daemon/query-client.ts`)
  invalidates a query again when its first read lands, for every `invalidateQueries` call (events, run patches, the
  stream's open, mutations); the app makes no plain `QueryClient`. A page
  coming back opens it at once instead of waiting out a retry, and one hidden 30 s or more gets a new socket, since
  one that died while a phone slept says nothing until TCP gives up.
- A mutation's `onSuccess`/`onSettled` starts its invalidations with `void` and returns nothing: TanStack Query
  waits on a returned promise, so the spinner and the caller's `onSuccess` would wait for the lists to be read
  again. Where a page reads the saved entity right after the save, write the returned entity into the cache
  first. The `10db/mutation-returns-nothing` lint rule enforces this in the shared mutations (`src/daemon/queries.ts`, `src/daemon/people.ts`, `src/views/board/batch/use-start-work.ts`); other mutations may wait on their refetch, because a drawer, an opened session or a started copy relies on it.
- `pnpm dev:preview` serves the UI with no token for 10db to run as 10db's own preview command, under the gate's
  sandbox; Open Page hands a tab at the daemon's dev UI origin (`/health`'s `devUiOrigins`: the configured origin and each live pass copy of that project) the daemon's address and
  its read-only dev UI token (`GET /dev-ui/connection`; never the app's own token) in the URL's fragment (`dev-ui-handoff.ts` in `@10db/contracts`), which `resolveConnection` keeps in the tab's session storage and
  drops from the address. A copied link never carries it
  (`decisions/2026-11-11-10db-runs-the-preview-while-a-pass-is-open.md`).
- To see a change in the running app from a sandbox, leave `pnpm dev:demo` running and open the address it prints: a
  daemon of its own with one project, "demo", so no first run waits on a download. `pnpm dev` opens on that first run.
- `pnpm dev` (`scripts/dev.sh`) shares one random token, kept in `.dev/ui-token`, between the daemon and Vite.
- `pnpm dev` and `pnpm dev:factory` serve the UI from Vite, which has no CSP of its own; `vite.config.ts` sends the
  window's `img-src` (read from `src-tauri/tauri.conf.json` by `window-csp.ts`, so the two cannot drift), so an image
  or stylesheet `url()` from elsewhere is stopped there as in the app. Only `img-src`: Vite needs inline scripts and
  its own websocket. `e2e/window-csp.spec.ts` checks it in WebKit; jsdom has no CSP.
- The window's `connect-src` reaches IPC, loopback and `https://*.ts.net:4319` (and `wss`), the share port
  (`SHARE_PORT_DEFAULT`) on a tailnet name. No other port: one would also reach other people's Funnel hosts, which
  answer on 443, 8443 and 10000. `window-csp.test.ts` checks every source; `e2e/window-csp.spec.ts` that WebKit lets
  4319 through and stops 443, 8443 and any other origin, for fetches and sockets.
- MSW 3 intercepts jsdom's `WebSocket` as is; no extra environment option is needed.
- Hooks, query keys and fixtures are scoped per backend entity (`daemon/<entity>-queries.ts`, `test/<entity>-fixtures.ts`), accounts first. An account secret is sent by `daemon/account-secret.ts`, never through TanStack Query, and never kept in UI state.
- Server state lives in TanStack Query; routes are code-based TanStack Router in `src/router.tsx`.
- Mantine components and theme tokens only; see `DESIGN.md`. Shadows are the elevation scale in `theme.ts` (`Elevation`: `edge`, `lift`, `float`; `var(--tendb-shadow-*)` or `shadow="lift"`); a new shadow uses one of the three, never its own values. A side panel that slides over the content is
  `SurfaceDrawer` (`src/shell/surface-drawer.tsx`), never Mantine's `Drawer`. Use the Mantine MCP server for
  component docs (pinned to our Mantine version).
- A Mantine `Modal`'s close button is named by the theme (`components.Modal` in `src/theme.ts`), so axe's button-name
  rule passes every modal's; a modal passes `closeButtonProps` only to name it differently.
- Dark by default; every view must work in light mode too.
- The React Compiler is on; don't hand-write `useMemo`/`useCallback` for render performance.
- Tests: few (`docs/architecture/decisions/2026-11-18-tests-cover-core-behavior-and-escaped-bugs.md`). The core e2e flows (`e2e/AGENTS.md`) are the check. A view or component no flow
  opens keeps one render test (Testing Library + MSW, hitting the daemon URL through MSW, never a real daemon).
  Pure code gets a test only as a tricky rule table or parser, and a bug that escapes gets its regression test.
- The window has no title bar (`titleBarStyle: Overlay`): the traffic lights sit on the sidebar's top row, on the
  title row's 44 px height (`trafficLightPosition`), and elements marked
  `data-tauri-drag-region` move the window. The native window's theme follows the app's color scheme
  (`setWindowTheme`), not the system's.
- `pnpm --filter @10db/desktop dev:shell` and `src-tauri/tauri.dev.conf.json` (never in a release build) give the dev
  window its own identifier and product name, so the single-instance plugin doesn't fold it into the installed app, and
  default `TENDB_DATA_DIR` to `.dev/data`, so it never reads the release app's data. `tests/repo` fails if the two Tauri
  configs share an identifier or product name. How to run each: `docs/development.md` (and the `10db-dev-window` skill).

## Views

This file keeps what crosses views.

- `src-tauri/`: the Tauri shell: the Preview window, the main window's navigation guard, the daemon supervisor, and the app and menu-bar icons (`app-icon.svg`, `tray-icon.svg`) (`src-tauri/AGENTS.md`)
- `e2e/`: the core flows and the rules for their specs (`e2e/AGENTS.md`)
- `startup/`: the startup screen until the daemon first answers: the mark filling, the boot steps (`src/startup/AGENTS.md`)
- `conversation/`: the conversation kit: markdown, the windowed list, tool call cards (`src/conversation/AGENTS.md`)
- `screens/`: screens for Plan's `see_screen` (`src/screens/AGENTS.md`)
- `served/`: the phone's app, a second build of this UI the daemon serves on the share listener (`src/served/AGENTS.md`)
- `shell/`: the frame: rail, panel, title row, content surface, drawers (`src/shell/AGENTS.md`)
- `views/board/`: the Board: columns, cards, task state, holds and batches (`src/views/board/AGENTS.md`)
- `views/factory/`: Factory: a project's goals (`src/views/factory/AGENTS.md`)
- `views/first-run/`: the first run (`src/views/first-run/AGENTS.md`)
- `views/inbox/`: the Inbox: cards across projects, checks and knowledge proposals (`src/views/inbox/AGENTS.md`)
- `views/knowledge/`: Knowledge: its tabs, shelves and lists (`src/views/knowledge/AGENTS.md`)
- `views/radar/`: Radar: Check, reports and findings (`src/views/radar/AGENTS.md`)
- `views/project-setup/`: the one project form (`src/views/project-setup/AGENTS.md`)
- `views/sessions/`: Sessions: tabs of chats, a fresh tab, the session bar (`src/views/sessions/AGENTS.md`)
- `views/settings/`: Settings: sections, Trust, Decisions, Models, accounts and integrations (`src/views/settings/AGENTS.md`)
- `views/sessions/plan/`: a session's Plan panel, Accept and the Plan's record (`src/views/sessions/plan/AGENTS.md`)
- `views/workbench/`: the Workbench: pages, passes, turns and pictures (`src/views/workbench/AGENTS.md`)

### Across views

- The window's frame is `src/shell/app-frame.tsx` (`src/shell/AGENTS.md`): a sidebar (a 200 px labelled rail, or 76 px icons only, and an
  optional panel the builder can resize (340 px until dragged), all bg1) beside a content column (bg0) with its own 44 px title row. A view draws its title and actions
  into the title row with `TitleRow` (a Settings page only its title and project badge, through
  `SettingsPageHeader`), and what sits under it at the top of its content with `PageIntro` (an
  optional one-line byline cut to one line with its text as a tooltip, an optional toolbar of tabs and filters);
  workspaces keep compact headers.
  `src/shell/page-loading.tsx` is what a page, panel, drawer or modal body shows while its data loads: animated
  placeholders shaped like what is coming (a table with its real headings, rows, fields, a log, cards), after 300 ms,
  never a lone spinner. A spinner stays only for work in progress that labels an action. A screen with a shape of its
  own keeps its skeleton beside its view and reuses the real component's constants, as `board-skeleton.tsx` does.
  A view never shifts as its data loads: a region that loads holds its final size with a skeleton shaped like
  its content, and a banner or row that arrives late has a slot of its own height from the start, so nothing
  under it moves (Settings › Overview's rows and summary strip are the pattern).
  `src/shell/count-badge.tsx` is every count: muted, or `tone` attention, in the theme's primary colour, when it
  needs the builder.
- `pnpm dev:factory:enable` and `:disable` (`scripts/set-factory-opt-in.ts`) never quit or open 10db, because quitting
  stops running work. The daemon accepts the dev page only when 10db started with
  `TENDB_DEV_UI_ORIGIN=http://localhost:1420` (`decisions/2026-10-29-dev-ui-over-the-factory.md`). How to run
  the dev window, the preview and the factory UI: `docs/development.md`. `scripts/*.test.ts` run in node, in their own
  vitest project (`scripts/vitest.config.ts`).
- `pnpm --filter @10db/desktop e2e` runs the core flows in Playwright's WebKit against the real daemon on the fake
  adapter: not the Tauri window, which has no scripted coverage and is checked by hand (`make live-acceptance` runs the
  daemon as a plain node process with the browser UI). Its rules: `e2e/AGENTS.md`. `pnpm dev` and `pnpm dev:window` keep
  Vite on 1420 and the daemon on 4317 when free, else pick others (`scripts/dev-ports.mjs`): read the URLs they print.
- Tests that need the native panel answer Tauri's IPC (`mockIPC` for `plugin:dialog|open`) rather than mocking `choose-folder`: the test setup imports the app, so a module mock registers after the real module loaded.
- Harness comparisons: as in `apps/daemon/AGENTS.md`; a label is `HARNESS_LABEL[harness]`.
