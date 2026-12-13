# apps/daemon/src/pictures

- `pictures/`'s browser (`decisions/2026-11-10-task-pictures-come-from-a-pinned-chromium-and-stay-on-the-mac.md`): only
  `pictures/playwright.ts`, `pictures/playwright-camera.ts`, `pictures/story-player.ts` and `lane-browser/playwright-driver.ts` touch `playwright-core`, and only `playwright.ts`
  loads it (a dynamic import). The browser is Chrome for Testing's headless shell at `BROWSER_PIN`
  (`browser-pin.ts`), which must be the build the pinned `playwright-core`'s `browsers.json` names (a test fails
  when they part); it is fetched, checked and locked down by `environment/pinned-install.ts` (`PinnedRelease`,
  `extractZipWithTar`). `browser-host.ts` launches it on first use with the renderer sandbox on, `HOME` and
  `TMPDIR` only, artifacts under `<data dir>/browser/artifacts`, and every request, loopback included, through
  `app-proxy.ts`'s proxy as Chromium's own switches (`launchOptions`); it runs one shot or sign-in at a time,
  holds the browser's processes in a lane process ledger (`browser-ledger.ts`, one lock for every browser, pictures' and each lane's, `createBrowserLaunches`: a launch marks the daemon's children first and a ledger never takes a marked or held root: the browser is the daemon's child
  whose executable, by its real path, is the pinned one; `ps`'s `comm` on macOS, `/proc/<pid>/exe` on Linux, whose
  `comm` is a cut name), refuses to launch with no ledger sweep, and closes after five idle minutes. The proxy
  forwards only the app's origin and a `CONNECT` to its host and port (`origin-guard.ts`, `proxyAllows`), and,
  for a shot of 10db's own dev UI, reads of the daemon's exact origin (`decisions/2026-11-12-the-pictures-browser-reads-the-daemon-for-10dbs-own-ui.md`);
  Playwright's routing (`requestAllowed`) is a first check only, because it never sees a redirect's next hop.
  `shotOutcome` and `OVERLAY_SELECTORS` are pure. A load notes the first of the page's own data requests (fetch
  or XHR on the app's origin) that answers 500 or more, by status and path, never its query; such a page shows the
  app's error, not its pages, so `shotOutcome` fails it ("the app's /api/x answered 500") and it is never paired
  or posted. `src/pictures/browser.live.test.ts` runs the real headless
  shell behind `TENDB_LIVE_BROWSER=1`, never in CI; a bump of `BROWSER_PIN` or `playwright-core` passes it first.
- `pictures/`'s service (Workbench spec §10-§13): `startPictures` (`pictures.ts`) starts after recovery and drives
  one capture queue (`capture-queue.ts`, a pure step over §3.2 of the plan: one load at a time; a newer turn
  picture replaces the waiting one; the page's next turn, a take-out, a pass entering ABANDONING and a
  changed app address abort a load, and nothing of an aborted load is written; an abandoning pass's
  afters wait until it leaves that state; while the browser is fetched or checked, as start-up does when a live
  project has an app address, befores and afters wait and a turn picture is not asked; the first waiting before
  starts ahead of every other request, then the first rehearsal;
  a story request (a rehearsal or a replay) is never deferred: the queue's
  `CaptureStep.dropped` names every one it declines, replaces or removes. A rehearsal (`rehearse`, asked by
  `report_pages`) plays the reported story on the task's live page with no frames, signed in as an after is; a
  task in a local copy is not rehearsed (its replay runs when the copy ships), and one that outlives the tool
  call's wait is told to the lane as a note. Once a fetch works after a refusal, the missed afters are asked again,
  `decisions/2026-11-26-an-after-picture-waits-for-the-browser-fetch.md`). It follows the bus: a local copy's task
  gets its after only when its batch is SHIPPED (a copy with its own app is below), and start-up catches up missing befores and last hour's afters. Which tasks and routes: `picture-routes.ts` (a pass page,
  or a Your-folder or `taskInPicturedCopy` task naming a page area whose route loads, no `[`/`:` segment; every route × the project's
  matrix). The before rule (`before-rule.ts`): a before is asked only while no task of its pass has a turn or
  put-back work (a pass page) or the task has no session (any other), no kept work, no judge `none` (`readTaskPicturesNeed`); a copy task needs `pictures`, or no answer and `takesPictures`. It is dropped when a session of the task reported a
  Write, Edit, MultiEdit, NotebookEdit or any Bash call (Codex's `command` and `apply_patch`) at or before the shot's end, or when a Codex session of the task started by then (Codex reports a call only once it ran); the write check runs when it is asked too. A task's first launch
  waits for its before through `RunnerOptions.awaitBeforePicture`, before its session exists, at most `BEFORE_WAIT_MS` (20 s); a copy task's with its own copy app waits 25 min (`BEFORE_HOLD_MAX_MS`), a pass page's for every before of its pass; a stop ends the before. Files (`picture-files.ts`): `<data dir>/screens/<2 hex>/<sha256>.png`,
  0600 (directories 0700), written under a temporary name and renamed before the row; a turn picture the store
  skips (same hash as the last) leaves no file. The dev login (`sign-in.ts`) runs the project's
  command through the unslotted gate runner under the gate sandbox with no project id, so it never turns Docker
  on, for at most 60 s; its log holds a token: `<data dir>/browser/<project id>/login-<ms>.log`,
  0600 before the command writes, deleted once read; the address is never logged. The storage state is
  `<data dir>/browser/<project id>/state.json` (0600, temp and rename), read back through zod
  (`storage-state.ts`). The state is forgotten when the app address or the dev login command changes. A capture signs in when no state is kept, and once again when a page lands elsewhere; a
  route still elsewhere after that says so once on the task's thread (`ELSEWHERE_NOTICE`) and on the status line, and gets no further sign-in for that task. A dev login stopped with its capture leaves the last sign-in as it was. No picture is taken before the API listens (`PicturesDeps.daemonPort`), nor of an app address on its port, checked again before each sign-in and shot. A refused browser fetch is retried on the next ask after ten minutes or when a pass opens. Start-up holds back the afters of a closing or abandoned pass, and removes dev login logs a stopped daemon left. Each capture logs its route, outcome and bytes; one that keeps nothing says why. `GET /tasks/:taskId/screens`, `GET
  /screens/:screenId` (a PNG, private and immutable; 404 once pruned) and `GET /projects/:projectId/pictures`
  are refused to screens. `DaemonOptions.pictures` is `{ kind: 'pinned' }` from the entry point; tests give a
  camera (`test/fake-camera.ts`); absent, the daemon takes no pictures and fetches nothing. No picture is
  uploaded or sent to a model, except a design review's and `check_design`'s (to the session's model), a PR's (uploaded
  with `prPictures`), a finished task's pair in its Linear `ended` comment (`linear/reporter-pictures.ts`) and a `lane` screen taken by a lane's own browser, which goes to that
  session's model as an image block when it fits the account's limits
  (`decisions/2026-11-24-lane-screenshots-go-to-the-lanes-model.md`).
- The story player (`story-player.ts`, `PageCamera.playStory`): a story is loaded as a shot is (same context, reach, viewport,
  storage state and fixed time; a start that is not `clean` ends it `NotLoaded`, an `elsewhere` one flagged so the service signs in
  again) and run by `runSteps` under 20 s for the steps and 5 s a step to find then act. Each step finds one element by role, label, text or
  test id (never CSS: none is `NoMatch`, several `ManyMatched`), acts, settles up to 3 s, must land on the app's own origin and a `keptRoute` page area
  (`kept-route.ts`'s `landedRoute`, after every step and `goto`; else `LandedOff`, the path never kept) and passes the outbound scan (caption, value, aria text without its `- /url:` link-target lines, which read as file
  paths on linked pages; else `Flagged`). A `goto` waits up to `LOAD_TIMEOUT_MS` (a dev server compiles a route on
  first visit), not a step's 5 s, within the story's 20 s.
  A step's `why` is a `StoryFailure` key, never an error message, target or page text (message logged, masked).
  `awaitedBox` rechecks the last `wait_for` (`decisions/2026-12-12-a-story-proves-the-screen-that-changed.md`).
- The sign-in check (`app-verify/` runs it; `sign-in-check.ts`, `sign-in-schedule.ts`; `POST /projects/:projectId/pictures/sign-in-check`,
  Settings › App Preview's Check Sign-In): the dev login is a contract (it creates its fictional user, runs only against the dev database, is safe to repeat and prints one sign-in URL or path), so it is checked.
  A check holds the app up (`holdApp`, else `ensureApp`), runs the saved command, signs in and loads the first page
  area route that loads (else `/`), only at the project's own address, read again before each step (`shootableAddress`; a
  printed address off the app's origin is refused by `parseLoginUrl`). It answers a `SignInCheckDto`: `signed_in` with
  the page as a PNG, `failed` with the exit code and the command's last lines, or `unchecked` when the app, not the
  login, kept it from telling (no answer, an error overlay, a browser that could not open a down app). A 404/410 first page (`ShotOutcome.NotFound`) fails the check and breaks a preview; a login on another origin
  fails at `SignInStep.Origin`. Rest: `app-verify/AGENTS.md`. The output is masked (`sign-in-output.ts`: addresses, queries, the outbound scan's secret patterns and long
  bare tokens). It runs by itself once the API listens, when the app address or the dev login command changes (the
  check under way is stopped), and every 24 h, for each live project with both; hourly while it fails or its card is open
  and no setup task is; and when `10db.json` or the base branch moves
  (`recheck`), and may start the app. A failure reports
  through `PicturesDeps.onSignIn`, and `daemon/start.ts` raises the project's one card (`inbox/sign-in-card.ts`), which
  a working check or picture sign-in closes, as does an `unchecked` check that got past the login; other
  `unchecked` ones change nothing. A cleared address closes it too.
- Setting the sign-in up (`inbox/sign-in-card.ts`, `mcp/sign-in-setup-tool.ts`): the failed card, and the card a
  change that leaves an app address with no dev login raises (`PicturesDeps.onNoSignIn`, never at start-up, so Not
  Now holds), offer Set Up Sign-In. Its answer makes a Your-folder task naming one area (`signInSetupTask`) and a
  setting-up card naming it (`SIGN_IN_SETUP_TASK`), which the failed card leaves alone while the task is open. Only
  that task's lane is offered `save_dev_login`: a command naming an email off the reserved test domains
  (`fictional-account.ts`) is refused unrun. The task fixes the repository's `dev-login` target or script and
  commits it. Where the start command runs in copies (`copyStartCommand`), any other command is proven in a
  throwaway copy at the lane's committed HEAD (`delivery/try-copy.ts`: start, sign in, picture, teardown, removal)
  and saved only on a signed-in picture; else it is checked by `checkDevLogin` (run from the project's folder,
  never recorded or announced, keeping no state unless it signed in), saved when `signed_in`, and a status card
  says it is not proven in a copy and why. A save goes through `patchProject`, whose change checks it again and
  closes the card. Each failed try is kept on the setting-up card; a run of the task that ends with that card
  still open rewrites it with the last try's step, problem and masked output and offers Set Up Sign-In again. `cannot` rewords the card
  with what was found and what the builder must decide, masked as prose (`maskedProse`: addresses, query strings and
  secrets, nothing cut), and keeps them in its detail (`SIGN_IN_CANNOT`, with the address and command they held
  for). A later failed sign-in that rewrites the card keeps those lines until the builder changes either.
- A failed check counts once (`SignInReporter.checkFailed`); a repeat with the stack up starts the setup task
  (`signInRepairVerdict`; `decisions/2026-12-08-a-repeated-sign-in-failure-starts-its-repair.md`). A throwing stack
  probe reads as a down stack. A refused start's reason lasts while its address, command and fingerprint stand.
- One command per intent: start (`appStartCommand`), sign in (`devLoginCommand`) and tear down
  (`copyTeardownCommand`). A committed `10db.json` that names one wins over Settings (`../project-file/AGENTS.md`);
  its app `url` is where a copy's app is looked for when the command prints no address, and the command is still
  told `TENDB_APP_URL` at `127.0.0.1:PORT`. Every run of one is told `PORT`, `TENDB_APP_URL` and `TENDB_PLACE`
  (`folder` or `copy`), and the command adapts. The file's `setup` action runs before a
  pass copy's app (`copy-setup-action.ts`, called by `preview/pass-apps.ts`), with the same variables. Each intent's last real run is an app setting per project
  (`command-runs.ts`: the command's hash, ok, when, copy or folder, the problem and masked output); a record for
  other text reads as none. App start, a copy's start, the file's setup action, a sign-in (ok only once the
  browser signed in) and a teardown write it; a dev login not saved yet (sign-in setup's candidate) writes only its proof, so a failed
  candidate never hides the saved login's result. Settings › App Preview reads it through
  `GET /projects/:id/commands`. The signed-in picture
  of a check or a Test in a Copy is `browser/<project id>/proof.png`, 0600, outside `screens/`, which prunes.
- A failed dev login leaves a record for the task updates (`sign-in-record.ts`, `createSignInReporter`, wired in
  `daemon/start.ts`;
  `decisions/2026-11-25-the-daemon-uploads-a-tasks-pictures-to-linear-and-says-why-it-has-none.md`): the command,
  its exit code and the masked last lines of its output, kept per project (`pictures-sign-in.<projectId>`) and cleared
  when a sign-in succeeds or the app address or dev login command changes. `Pictures.outlook(taskId)` is the one place that says what a task that names a page can expect of
  its after: `none` (with a `why`: no app address, no page named, no capture recorded), `wait` (an After capture of it, verdict included, is queued or running), `later` (a local copy not yet shipped) or
  `skipped` with the reason (a separate copy, the recorded sign-in failure, a refused browser); the Linear `ended` and
  landing comments and the Slack post read it, and the Linear reporter waits on `wait`.
<<<<<<< 8bbf9af9d021e656e18ad9f031ee9cb82dcd62d0
  Each answer also carries a `cause` from contracts' closed `OutlookCause`, one per branch of `outlook`, set where
  the branch answers and never read from the reason's words; `not_known` is the last branch, where nothing still
  held says why (a failed capture's cause lives in memory and is lost on restart). A new branch adds a cause.
||||||| f47b5e4e8
  Each answer also carries a `cause` from contracts' closed `OutlookCause`, one per branch of `outlook`, set where
  the branch answers and never read from the reason's words; `not_known` is the last branch, where nothing still
  held says why (a failed capture's cause is in memory and gone after a restart). A new branch adds its own cause.
=======
  Each answer carries a `cause` from contracts' closed `OutlookCause`, one per branch of `outlook`, set where
  the branch answers, never read from the reason's words; `not_known` is the last branch, where nothing held
  says why (a failed capture's cause is in memory, gone after a restart). A new branch adds its own cause.
>>>>>>> cbbb1cb838291c16132900a3754354220cb5f5cd
  A failed capture is `memory_refused` on typed evidence (`noRoom`, an ended wait for room), else `capture_failed`.
  The 10db-task skill's `pictures` read (`delivery/picture-summary.ts`) sends the cause and never the reason.
- The broken preview (Workbench spec §8.2, §8.4,
  `decisions/2026-11-10-a-broken-preview-is-read-from-the-page-load-that-takes-the-picture.md`): each capture of
  a pass page judges the load of its page route (`pageRoute`, its viewports and themes as one, `routeLoad`) by
  the pure rule `pictures/preview-rule.ts` and writes it in one write (`pictures/preview-marks.ts`
  `judgePreview`): `passes.preview` (the last judged load, pass-wide), the page's mark (`pass_preview_marks`)
  with a thread notice offered with Send to Agent (`PREVIEW_NOTICE`, never sent), the header's `preview` notice
  when no turn is named, and on two broken turns running Move to a Separate Copy once per mark where copies are
  allowed (`askMoveToCopy` takes a hazard or a route cause). A load while the page works again or another page
  holds a shared area, or that the browser itself failed (`Shot.cameraFailed`), counts for nothing; a marked page
  is shot after every Ready turn; a mend takes back the offer, withdraws the mark's Move card and logs the
  minutes broken and the task. A Move card's Not Now holds for its own cause (hazard or preview).
  `pass.preview_broken` and `pass.preview_mended` are pass events; `passView` fills `PassPageDto.preview` and
  `PassViewDto.preview`.
- Pruning (`pictures/prune.ts`, `decisions/2026-11-10-turn-pictures-are-pruned-14-days-after-their-task-is-done.md`):
  at start and every 24 h, turn pictures of a task done or cancelled 14 days ago are marked pruned, and every
  file only pruned rows name is deleted, a failed removal included; befores and afters are kept. `TaskScreensDto.fromGoal` holds, for a task in
  a goal, the newest after (else before) each other task of the goal kept on its page route.
- On-demand pictures for a design check (`decisions/2026-11-20-design-review-shows-the-app-to-the-sessions-model.md`): `PageCamera.drawHtml` draws a mock-up's HTML (`@10db/contracts`' `mockupDocument` and `MOCKUP_CSP`, shared with the window's iframe) in a context with JavaScript off, no proxy reach (`reach` null: only `about:blank` and `data:` pass, the proxy refuses everything) and every other request refused; `browser.live.test.ts` holds all four layers at once. `Pictures.shootNow` shoots the routes in the matrix's first viewport and theme, signed in as a capture is, through the host's one-at-a-time `use`, after `holdApp` (the preview's `hold`) says the app answers; it answers `{ shots, missing }` (each missing route's reason) and writes files only (`writePicture`). `drawMockup` caches the drawn PNG in memory by the hash of HTML, viewport and theme. `design_checks` rows (`checkShotsOf`, `design-shots.ts`) name their files, so `removeUnnamed` also asks `designCheckNames`; `prune.ts` deletes a check 14 days after its task ends, or after it was made when it has no task (a Design review). `GET /tasks/:taskId/design-checks`, `/design-checks/:checkId/mockup` and `/shots/:index` are refused to screens.
- A pass page's pictures, a before included, are taken at its pass's copy: `resolveSite`, capture's skip and
  `siteStands` all key on the request's `passId`, so a pass page never falls back to the shared app (`copyOfPass`:
  the copy `ready`, with its folder and `appUrl`); one whose copy is not ready takes none, and `siteStands`
  holds only while the copy stays ready at that address. A closing pass's afters are taken in its copy, which
  stands until the close ends; the retire drops (`dropPass`) a queued one
  and aborts a running one, waiting at most 15 s, before it removes the copy. The Preview window (`signInForPreview`) signs
  in at the live pass's copy, under its own storage state. `laneSignIn` hands a QA lane the shared app's state,
  cut to the app's host cookies and origin (`cutToApp`), running the dev login once per project when none is
  kept. Its problems are a closed set (`laneSignInProblem`); shared-app dev logins (`signInOnce`, no copy
  site) run one at a time under a lock inside `signInOnce`.
  `laneCopySignIn` (a held non-pass QA copy, `lane-browser/AGENTS.md`) runs `copySignInCommand` through
  `exchangeLogin`, writing or recording nothing but the login's output file under the browser folder (0600,
  deleted when it ends). A shot at an origin `devUiOrigins`
  (`screens/dev-ui-origins.ts`) names, 10db's own UI in a pass copy included, is handed the daemon's connection
  and may read it; the daemon's CORS check and `/health` read the same set at each request, and a closed pass's
  or another project's copy is never in it.
- A separate copy's own app (`decisions/2026-11-25-a-copys-pictures-come-from-its-own-app.md`): a project whose
  copies serve an app turns on Copies Run Their Own App (`copiesRunApp`), and its `appStartCommand` then runs in
  copies too (`copyStartCommand`, every copy path's one reader). `resolveSite` (`pictures.ts`) gives every picture of a
  task whose copy stands, a copy task's before included, (`copyOfTask`, `copy-task.ts`: local or pull-request, not landed or retired, with a
  worktree) the copy's site: `runCopyApp` (`copy-app.ts`) runs the command in the copy's folder through the gate runner with
  the copy's id, for at most 20 minutes (a start may rebuild a template; a timeout names its last line), its log kept as the dev login's is, and `copyAppAddress`
  takes its last line as a loopback origin off the daemon's port and not the shared address. In every copy
  (`decisions/2026-12-08-every-copys-app-command-is-told-a-port.md`), a
  pass's `PORT` is the free port 10db picked, a local or pull-request copy's is read from its id (`copyAppPort`,
  `sandbox/command-env.ts`), so one command runs in both. The dev login
  runs in the copy's folder with `TENDB_PLACE`, `TENDB_COPY_ID`, `TENDB_COPY_NAME` and `TENDB_APP_URL` (`signIn`'s `PictureSite`; `sandbox/env-allowlist.ts` lets `TENDB_APP_URL` through), and its state is
  `browser/<project id>/copy-<copy id>.json`; `forgetStorageState` drops every copy's state with the project's,
  since every port shares a localhost cookie, and a changed start command or copy switch forgets them too. A pass's copy also opens its tracked env files to the command (`runCopyApp`'s `app`); `createSignedInLoad` (`copy-signed-in-load.ts`) signs in at its site and loads the first page route, which a pass app's health check reads, and `forgetCopyStorageState` drops one copy's state. With the
  command set, `workstream.changed` to DONE asks a copy task's after and start-up's catch-up counts copy tasks;
  a failing command logs a warning and a local copy's after comes at SHIPPED, in the shared app. A
  pull-request copy never does (`holdCopy`;
  `decisions/2026-12-07-a-pull-request-copys-pictures-come-from-its-own-app.md`). `SiteMiss` words every
  outward miss; a pull-request after short of memory waits once (`roomRetries`,
  `decisions/2026-12-12-an-after-short-of-memory-waits-once-outside-the-capture-queue.md`). A copy task keeps one after: a second capture does nothing. `shootNow` takes the task's id (`check_design` passes
  it), shoots a copy task in its copy's app, and holds no preview for it. Given
  `appUrl` (a worktree's own preview, from `check_design`), it shoots there with the project's shared sign-in and
  holds, starts and copies nothing; it refuses the daemon's own port.
- Try It (`copy-preview.ts`, `/tasks/:taskId/preview`; `POST` takes `{answer?, how?}`): the sign-in address it returns
  carries a token, is never logged, and both routes stay refused to the dev UI and the agent skill.
- `PicturesDeps.ensureApp` (`app-start/`, `decisions/2026-11-26-10db-brings-the-dev-stack-up-before-a-picture-or-a-sign-in.md`)
  runs before a capture's shots, before each dev login (a failed one sets the status line's sign-in problem) and
  before `shootNow`'s `holdApp`; a stack that will not start skips the capture or sign-in, logs why, and leaves the
  project's one Inbox card. Absent, nothing is checked.
- `PicturesDeps.onAfterCapture` is told, for every After capture of a task outside a pass that was not stopped
  and has its verdict (below), which task it was (what the capture kept is already stored); the pictures module
  imports nothing of Slack or delivery, and `daemon/start.ts` hands the call to `delivery/slack-picture-post.ts`.
- Readiness (`page-ready.ts`, `picture-diff.ts`, `playwright-camera.ts` `settle`;
  `decisions/2026-11-30-destinations-post-a-tasks-stored-picture-verdict.md`): a shot sets the page's date
  with `page.clock.setFixedTime` before its scripts run (timers still run; an after reads the date its before
  read, stored as `task_screens.page_time`), loads, then within `settleMs` (15 s for an after or a turn picture,
  what is left of the launch's 20 s for a before, at least 2 s) waits for 10db's one fixed script (`EVIDENCE_SCRIPT`,
  never page- or project-supplied code) to find no busy marker (`BUSY_SELECTORS`) and no infinite animation in
  view, or, when the project sets `readySelector` (Settings › App Preview, plain CSS, no `>>`), for that selector
  to show instead; the pure rule over the answer is `pageNotReady`. The app's own error or loading state is
  not ready either (`decisions/2026-12-02-slack-posts-one-clean-after-or-the-story.md`; `isAppNotReady`): a
  visible `role="alert"` with text (`app error`); a load-time fetch or XHR to the app's (or daemon's) origin that
  answered 5xx or never answered, unless a later same method and path answered below 500 (`failed call`,
  `failedCallTracker` in `shoot`; 4xx, other origins, cancelled and guard-refused calls never count); a visible
  leaf saying only "loading" or "please wait" (`loading text`). Then two shots in a row must be equal; the
  grid cells (16 px) that differed between earlier unequal shots are the shot's `motionCells`. A `Shot` says
  `settled` and, when not, its `settleReason` (`busy marker`, `animation`, `ready selector missing`, `still
  changing`, or the three above); `shootNow`, the sign-in check and design checks take the default 5 s and no
  fixed date. An
  unsettled before or after is stored (`task_screens.settled` false) but left out of `listTaskScreens`, so no
  list, pair or post sees it; a turn picture is kept and shown whatever it was.
- Follow the change (`picture-routes.ts` `pictureRoutes(…, changed)`,
  `decisions/2026-12-07-an-after-follows-the-change-to-any-page-area-and-falls-back-to-the-named-ones.md`): an After
  of a task outside a pass is taken of every page area of the project a file the task's run changed falls in
  (`PicturesDeps.changedFiles`, `delivery/task-changed-files.ts` over `run-commits.ts`, handed in because pictures
  imports nothing of delivery; `areaMatches` over the area's globs), whether the task names the area or not, plus
  the routes its agent reported, named pages first. A change that finds no page that way but touches a file a page
  could show (contracts' `page-routes.ts` `isUnshownFile`: not only tests, specs, Markdown or `.github`; the runner's
  forced QA reads the same rule) takes the page areas the task names, in the task's order, at most four; reported routes add
  to either. One after takes at most `AFTER_ROUTES_MAX` (8) routes, reported ones first, so a copy's app
  answers them all inside its teardown's wait. The choice is contracts' `picture-selection.ts`
  (`selectPictureRoutes`, and `keptReportedRoutes` for what was reported), which the skill's `pages --preview`
  also calls: change the rule there, never in one of the two. With no changed file, or none git
  could list, only the reported routes are taken. So `askAfter` asks every task outside a pass that
  `afterMayFollowChange` (Your folder or a pictured copy, a project with a routed page area) and the capture
  decides; `outlook` answers `wait` for a queued after only when the task names a page, so nothing waits on a
  backend task's capture.
  Such a task's brief carries the pictures rule too. Befores, turn pictures and a pass
  page's after still take every page area the task names. `report_pages` is
  accepted for any task that takes pictures, a task in a local copy included.
- The verdict (`verdict.ts` `taskVerdicts`, run by `judgeAfter` in `pictures.ts` when an After capture that kept
  pictures ends, written to `task_picture_verdicts`): per route, in the viewport and theme it was first pictured
  in, the first settled before against the newest after: `same` (one file, or no cluster, `clusterChanges`, of ten
  pixels once the two shots' motion cells are ignored, pixelmatch threshold 0.1), `changed`, `after_only` (no
  settled before, with why) or `unsettled` (the after's reason). A before counts only when `usableBefore`: settled,
  with a `page_time` (rows from before readiness checks have none), and, outside a pass, taken after the task's
  first run began (`runStartOf`). A capture with an unsettled after is asked once more at the back of the queue
  (`afterRetries`, `afterTried`) and fires nothing; that verdict is final, except that an `isAppNotReady` after is
  asked again after 1, 5 and 15 minutes (`scheduleNotReadyRetry`, `NOT_READY_DELAYS_MS`, cancelled by `stop`,
  cleared by any other verdict). `afterFailedWhy` (in memory) holds the capture's own reason when an after kept
  nothing, with its `OutlookCause`; `outlook` answers them as `skipped`, ahead of the project's last sign-in failure.
  Live text is set aside (`live-text.ts`, `decisions/2026-12-01-a-verdict-sets-aside-live-text.md`): a shot with
  `keepPage` also keeps `Shot.liveBoxes` from 10db's own `LIVE_TEXT_SCRIPT` (never page code): every element the page
  declares live (role `timer` or `marquee`, a `<time>`, or `data-10db-live`, the opt-in a project uses to mark a
  live region; `status`, `log` and `aria-live` are not declared) and each element whose own text looks live, in
  document coordinates. Their pixels are masked in both `comparePictures` and `comparePages` (`liveMasks`: each
  declared box that has a declared box of the same place and size (overlap half of what both cover) in the other shot, and a before and an after
  box that differ only in live words within 32 px; boxes are cut to the picture, one over 25% of it is dropped,
  and masks covering over 30% of it, each point once, all drop), and the aria diff cuts each shot's declared texts that are also
  declared in the other shot (never one over 60 characters) from every line's name, drops the lines under a `timer` or `marquee`, and skips a
  removed line and an added line with the same `liveForm` (`liveLinePair`). A row kept without boxes compares as
  before: the text rule only.
  A file gone or a picture that will not decode is `unsettled` or `after_only` with the reason, never missing. The
  verdict is keyed to the newest after (a later after replaces it); readers treat one as stale when an after came
  after its `computedAt`. Start-up's catch-up asks the after again for a task whose newest after is
  unsettled with no verdict (`afterOwed`).
- `PageCamera.crop` takes a picture of one element, for a reviewer's note. It runs in a fresh context under the
  shot's origin guard and deadline, adds each cookie as `{ name, value, url: appUrl }` (host-only, so no
  `Set-Cookie` attribute is parsed), and finds the element with `locator('css=' + selector)`: a reviewer's
  string never picks a selector engine and is never evaluated (a selector with `>>`, which chains engines, is
  refused, as is a `url` off `appUrl`; `__Host-` and `__Secure-` cookies are dropped over http). The clip is the element's box padded by 24 px
  (Pick on Page's `PAD`) and cut to the viewport, taken at the reviewer's device scale factor (at most 3), at 1
  pixel to a CSS one when its long side would pass 1,600 pixels, and cut to 1,600 CSS pixels a side. A `review` picture is not in
  `prune.ts`'s task-done kinds, which would remove a crop 14 days after its task is done while its note is
  still open: the mailbox's retention write (`review-links/mailbox.ts`) marks the crops pruned when it deletes
  an ended link 30 days after it ended, and the picture sweep removes the files.
- The composite (`decisions/2026-12-01-a-changed-page-is-posted-as-one-composite-drawn-by-the-pictures-browser.md`,
  amended by `decisions/2026-12-12-slack-shows-a-changed-pages-before-and-after-beside-its-story.md`): a
  before or after shot (`ShootInput.keepPage`) also keeps the whole page (`Shot.fullPng`, at most 8,000 px high) and
  its aria snapshot (`Shot.ariaText`) in `task_screens.full_sha256` and `aria_text`. When the verdict is made, a
  `changed` route is compared whole (`comparePages`, the shorter padded and the padding counted), `planCrop` picks the
  part shown (its `bands`), `aria-caption.ts` words the first one or two text changes (scanned whole by the outbound scan, then cut
  to 120 characters), and `composite.ts` draws it through `drawHtml` (`composite-html.ts`: `data:` images, no
  script). The draw starts only when no before waits (`untilNoBefore`, at most 15 s), and the verdict is stored with
  its composites (`task_picture_composites`) in one write, so a destination never sees one without the other;
  `composing` holds `onAfterCapture` and `outlook` back meanwhile. A draw that fails leaves the route to its raw pair.
  The same change in several looks of a route is drawn once for the first (`alsoIn`). A text change with no pixel
  cluster makes the verdict `changed` (`its text changed`). Known limit: an app that scrolls an inner container has
  a full page equal to its viewport.
- `pictures/story-frames.ts` is pure (`gifenc` loads as CommonJS, so its names come from `default`). A caption is
  agent text drawn into a signed-in page, so it is escaped (`& < > " '`) and never part of an attribute; numbers go
  through `px`. The caller checks a GIF against `GIF_MAX_BYTES`.
- The replay (`playReplay` in `pictures.ts`): once a task's verdicts are final, the newest story of each verdict
  route is replayed, run as an after is, even when no route changed. A story played whole becomes a GIF, kept beside
  its PNG composites in the verdict's write; a story that failed or was dropped keeps the composite and a failure
  key. A story route with no verdict route posts nothing, and a newer after's replay supersedes the older. Every
  sentence and caption kept passes `scanOutbound` first.
- A copy profile (`repoFile.copy`) starts a copy (`copy-stack-ready.ts`): the address is `http://127.0.0.1:<port>`, `webBinding` and each health path replace `answersInTime`, and `lastCommandRuns` reads either command's run.
- `browserSignIn`: Open in Browser's one-use dev-login link, `next` = route; never logged.
