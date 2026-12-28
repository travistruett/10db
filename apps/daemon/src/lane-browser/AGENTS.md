# apps/daemon/src/lane-browser

The browser a lane or a chat drives against its own servers: its reach (what a page may load), its lifecycle, its driver and its tools.
Below, "lane" holds for a chat too unless the first bullet says otherwise
(`decisions/2026-12-28-a-chat-gets-the-lane-browser-for-the-app-it-started.md`).

- **A chat's browser** (`session.owner.kind` is `chat`, built by `chat/hooks.ts`): refusals say "chat", the tools
  carry `CHAT_BROWSER_TOOL_DESCRIPTIONS`, and it has no builder app, runtime app or sign-in. A Full access
  chat's session sets `anyLoopback`: any loopback listener is owned, with no ledger, probe or compose reading
  (the daemon's and the proxies' ports are still refused first), and `fileAccess` is null, so `browser_upload`
  refuses. A chat with no sandbox and no Full access is offered the tools and each answers `noBrowser`. Its
  screenshot is a `conversation_files` row on a `notice` item whose body is a `picture`, not a task screen; its
  budget is the conversation's inline files.

- **Targets** (`lane-reach.ts`, pure): http or https to exactly `localhost`, `127.0.0.1` or `[::1]`, any
  other spelling (`0.0.0.0`, `127.0.0.2`, `[::ffff:127.0.0.1]`, `*.localhost`, a decimal or hex address)
  refused by name, and `file:`, `view-source:`, `chrome:`, `filesystem:`, `javascript:`, `data:` and
  `blob:` refused. The proxy takes only `CONNECT host:port` or an absolute `http://` request.
- **Fixed refusals**: the daemon's port and every lane proxy's, before anything is read.
- **The ledger rule**: with the project's localhost switch on, a port is owned when every `lsof -sTCP:LISTEN`
  listener's process chain (from one process-table reading, by pid and start time) reaches a member of the
  session's ledger and none of the chain is a lane browser's pid, and the listener addresses include a loopback
  one (`127.0.0.1`, `*` or `0.0.0.0` connects to `127.0.0.1`, else `[::1]`, `::` to `::1`).
- **The runtime app rule** (`runtime-app.ts`, `runtimeAppFor`): a QA step in a copy whose app 10db's runtime holds
  (`runner/qa-app-hold.ts`) reaches that app's port (`PortSession.runtimeApp`, fixed at session start from the
  lease's address and the app's ledger, the runtime's or its pass's). It sits after the ledger rule and before the builder
  app rule: the port is owned when every `lsof` listener's chain reaches a member of that ledger file (read at
  each judgement, `runtimeMembers`) and none of the chain is a lane browser's pid, the listeners include a
  loopback address, and the probe's acceptors pass the same test. It needs neither the localhost switch nor a
  process of the lane's own ledger, since the lane starts nothing
  (`decisions/2026-12-08-a-qa-lane-reaches-the-runtimes-app.md`).
  A signed-in Compose app may instead carry the launch's private `holdsPublisher` proof. It is read before
  the listener judgement and again after the acceptor wait, never cached or shared in flight; exactly one
  `127.0.0.1` listener and its matching acceptor must agree. A loss closes the browser and proxy, including active
  tunnels and HTTP streams (`decisions/2026-12-21-a-signed-in-qa-browser-follows-one-compose-publisher.md`).
  The launch lock rechecks the lease and cancellation before handing off cookies. A revoked proxy
  refuses even pending requests whose ownership checks finish later.
  The QA session must itself have Docker permission when it uses that proof. `publisherRefused` marks a launch
  whose explicit or observed Compose publication failed verification; it gives no reach and lets the camera
  decline automated capture without mistaking the app for an ordinary host process.
- **The probe** (`PortReaders.acceptors`), only after a rule passes: the daemon makes a byteless connection to
  exactly the address the proxy would use and holds it. The acceptor exists only once the server calls accept,
  so `lsof -nP -iTCP:<the probe's local port> -F pn` is polled up to about a second, and only a socket named
  exactly `<address>:P-><probe address>:<probe port>` counts (`probe-holders.ts`: an unrelated socket that merely
  mentions the port, or the daemon's client end, does not); every holder but the daemon must
  be a ledger member or descendant (ledger rule) and one of the pids `lsof` showed listening (both rules). No
  holder in time refuses "did not accept in time"; an acceptor `lsof` cannot see (a root-owned `127.0.0.1:P`
  beside a lane's wildcard socket) refuses the same way, as does a failed probe. A one-shot listener
  (`nc -l`) is consumed by the probe. The proxy's own connection that follows is the same window as the cache.
- **The compose rule**: with Docker on, a port is owned when every publication of it is a Compose stack whose
  working dir (a real path) is in the session's copy or temp dir and in no registered checkout, bound to
  `127.0.0.1`; or `0.0.0.0` or `::` while no `lsof` listener on the port is bound to `127.0.0.1` (a `::`
  counts only beside `0.0.0.0` or `127.0.0.1`). Any other address is refused. The probe's acceptor must be
  one of the `lsof` listeners (Docker's own process, never the lane's).
- **The builder app rule** (`builder-app.ts`, `builderAppFor`): a QA step whose checkout is the project's own
  folder (`repoPath`), in no copy and no pass, on a project whose `appUrl` passes `laneUrlTarget`, also reaches
  that port whoever started the server on it (`PortSession.builderAppPort`), signed in at launch. It sits after
  the ledger rule and before the compose rule: the port must have an `lsof` listener bound to loopback and the
  process that accepts the probe must be one of them; one process must hold every listener and none may be in any
  lane session's or lane browser's ledger (`ledgerMemberKeys` reads every ledger file but a preview's, which is the builder's app), else it is refused as shared; a port the lane's own ledger owns keeps the ledger rule,
  and `fixedPortRefusal` still refuses the daemon's and a proxy's. `builderApp` is fixed at session start, so a
  changed app address takes effect at the next session
  (`decisions/2026-12-01-a-your-folder-qa-step-drives-the-builders-running-app.md`).
- **Cache and rate** (`port-owner.ts`): an owned verdict is kept `PORT_CACHE_MS`, a refusal
  `PORT_REFUSAL_CACHE_MS`; a session gets `PORT_CHECKS_PER_MINUTE` fresh checks a minute, counting only ports
  with no owned verdict in the last minute, past which a new port is refused (cached ones still answer). A failed reading (`lsof`, `docker ps`, the process table) is a refusal that says so.
- **The proxy holds** (`lane-proxy.ts`): Playwright's routing is a first check; the proxy answers every
  connection by asking `PortOwner.check` and connects only to the address it returns, never a name.
  `lsof` and `docker ps` run through `execFile` with an argument list, a 5 s deadline and a fixed env. `lsof` runs
  and is read only through `lsof/` (`runLsof` with `PartialOutput.OnlyEmpty`, `lsofRecords` with a zod schema): exit 1
  with nothing printed is no listener or holder, output beside any failure, or output that does not fit the schema
  (a listener name that is not `host:port`, a bad pid), throws `LsofUnreadableError`, and the reading is a refusal
  that says so, never an empty answer.
- **Lifecycle** (`lane-browsers.ts`, `createLaneBrowsers`): one entry per session, and everything on the
  entry's queue (calls, launches, the idle close, `end`, `close`), so a close never races a launch. A call
  runs under `CALL_DEADLINE_MS` counted from its arrival; the driver it gets stops when the deadline or the
  session ends, and a call that will not stop has its browser closed out from under it
  (`BROWSER_CLOSE_MS` later). The first call with no browser (or a crashed one) fetches nothing itself: it
  asks the build shared with pictures, answers "fetching" at once while it downloads, then makes the
  session's artifacts dir, a ledger of its own, a port owner and proxy, and launches inside the launch lock
  (`pictures/browser-ledger.ts`: `mark`, launch, `track`), so ending one session never stops another's
  browser. A `BrowserStuckError` closes the browser; idle five minutes closes it; each says so in the next
  answer's `notes`. `end` runs as the session does (`RunnerOptions.endLaneBrowser`), after any launch under
  way, and later calls for that id are refused. A browser a crash leaves is reaped by the ledger sweep at the
  next start. With no sandbox roots (`ledgers` null) every call is refused. A builder-app session's launch
  also asks `deps.signIn` (`Pictures.laneSignIn`) for the project's sign-in, memoized on the entry
  (`signingIn`) while it runs: past `SIGN_IN_CHECK_MS` (1 s) the call answers "10db is signing the browser in
  to <appUrl>; try again in a minute" and the run goes on. Once it settles the memo is cleared, so a relaunch
  reads the kept state fresh. The launch's `notes` say it signed in as the dev-login test user, or that it
  could not and why (a closed-set sentence, never a command's output); a project with no dev login launches
  unsigned with no note. The state is never logged. A QA step outside a pass whose copy app the runtime holds
  (`session.copySignIn`, set by the runner) asks `deps.copySignIn` (`Pictures.laneCopySignIn`) instead, under
  the same memo, deadline and end signal: it runs the copy's saved dev login and keeps nothing, so every relaunch
  runs it again. The login runs only on proof that the runtime's own launch serves the leased address: the
  address must give a pin (`signedInPin`) on `runtimeApp.port`, and `held` (a fresh pinned port owner each
  time, so no kept verdict stands in for a reading) must say owned before the command runs, again before
  its state is answered, and once more before that state seeds a browser (a sign-in can outlast a call's wait); otherwise it answers `APP_NOT_HELD_PROBLEM` and the browser launches unsigned with
  "10db no longer holds the copy's app", so proof of the copy alone never runs a login. A retired copy is refused
  before and after the run ("The copy is gone"), and a changed login command aborts the run or discards its answer.
  Signed in, the browser is pinned to the leased origin (`SignedInPin`: host as written, port and scheme):
  - The driver's route guard, its WebSocket guard and `open` judge every URL with `pinnedUrlTarget`, and the
    proxy passes the written host and whether it is a tunnel to the port owner. Anything else is refused
    (`SIGNED_IN_PIN_REFUSAL`) before any reading: another port, `localhost` for `127.0.0.1`, https for http,
    so redirect hops, subresources and sockets too. A tunnel names no scheme, so for an http app the proxy
    passes one to the pinned host and port (a WebSocket needs it); the driver holds the scheme.
  - The pinned port is owned by the runtime app rule alone (`PortSession.signedIn`): the lane's own ledger,
    a builder's app and a compose stack never own it, so a server the lane starts there once the app stops
    gets no cookie.
  - A kept verdict holds only while the runtime ledger names the same processes, read at every check. Once
    the pinned port is refused the owner refuses every later check (`SIGNED_IN_APP_LOST`) and the browser is
    closed with a note that its cookies were cleared; the next call relaunches and the proof decides.
    A copy with no saved dev login and a failed one launch unsigned and unpinned, each with its own fixed note.
    A signed-in copy is checked after Chromium starts, before seeding, and on either side of each
    browser call. Lost ownership retires that browser immediately, including its queued reads.
- **The driver** (`playwright-driver.ts`, `launchPlaywrightDriver`): one context per launched browser (its
  cookie jar; seeded with the sign-in's `storageState` for a builder-app or copy sign-in session), downloads refused, service workers blocked. Playwright's routing is the first check and the
  proxy is what holds: an http(s) request passes when `laneUrlTarget` names a port; `data:` and `blob:`
  pass unless they are a main-frame navigation; every other scheme is aborted. WebSockets connect only to a
  loopback target. A main-frame navigation the route cannot see (to a scheme other than http(s)) is sent to
  `about:blank`. Each refusal goes in the next answer's `refused` as `<method> <origin><path>: <why>`; the
  proxy's own 403 (marked `PROXY_DENIED`, which it strips from an app's plain-HTTP answers; an https answer passes
  through the tunnel unread) and a bare `ERR_FAILED` or tunnel failure are read as proxy refusals.
- **Pages, dialogs, snapshot**: a popup or new tab becomes current; past `BROWSER_MAX_PAGES` the oldest closes
  with a note. `alert` and `beforeunload` are accepted; `confirm` and `prompt` are dismissed unless the
  `browser_act` in flight said `dialog: "accept"`; each is reported in `dialogs`. A snapshot is
  `ariaSnapshot({ mode: 'ai' })` cut at `SNAPSHOT_MAX_CHARS`. A call stopped by its signal probes the current
  page; one that will not answer throws `BrowserStuckError`, so the browser closes.
- **Uploads**: `browser_upload` with a `ref` alone puts the files into that file input. A page that hides its
  input behind a button takes `{ ref: <the button>, paths, via: "chooser" }`: the driver clicks the button
  once and gives the bytes to the chooser this page then opens. Nothing is clicked without `via`, and no
  hidden input is searched for. The chooser listener is the call's own and goes when it ends or is stopped.
  A click that no chooser followed may still open one late, so the page takes no further chooser upload
  until it loads a new document (`browser_open` again). In use: a snapshot shows `button "Upload Files"
  [ref=f1e2]` and no input; `browser_upload { ref: "f1e2", paths: ["fixtures/a.png"] }` answers `Node is not
  an HTMLInputElement` and touches nothing; `{ ref: "f1e2", paths: ["fixtures/a.png"], via: "chooser" }`
  attaches it. A refused path is refused before the click, so it never opens a chooser. A note saying no
  file chooser opened means nothing was sent: the control opened no chooser within the wait, whether it is
  not an upload trigger, its chooser is slower than the wait, or the page uses `showOpenFilePicker`. Only a
  new document clears the block; a `browser_open` that changes only the `#fragment` keeps the old document,
  where the late chooser could still open, so `browser_open` the URL without the fragment.
- **Live tests** (`TENDB_LIVE_BROWSER=1`, never in CI): `pictures/browser.live.test.ts` runs a lane browser
  against two loopback servers, one in the session's ledger; `test/lane-browser-upload.live.test.ts` uploads
  through the tool in the pinned browser, both ways and the refusals, and checks the bytes its server got.
  It keeps the browser under `TENDB_DATA_DIR` when set, else the default data dir, and downloads it from
  `cdn.playwright.dev` the first time.
- **The tools** (`mcp/browser-tools.ts`, offered by `mcp/server.ts` `laneTools` when `McpDeps.laneBrowser` and
  `dataDir` are given): `browser_upload` reads each file itself in `mcp/browser-files.ts` (`O_NOFOLLOW`,
  a regular file, a fresh `readAccess` that must land in the copy, temp dir or setup reads, the same dev and
  inode, 50 MB a call) and hands the driver bytes. `browser_screenshot` writes the picture, then one write with
  its `lane` screen (URL without query, title, note, whether it was sent) and its `browser` evidence, then a
  copy under `<tempDir>/10db-screens`; it shares the model's picture budget with `check_design`
  (`mcp/picture-spend.ts`). Lane screens are pruned like turn pictures.
