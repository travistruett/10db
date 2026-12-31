# app-runtime

One daemon service runs the app of every copy that is not a pass's: a task's (Try It, a lane's pictures), a
scratch copy's, an onboarding proof's (Test in a Copy), a review link's (a share). A pass runs its own app, which is only held here.

- `app-runtime.ts` holds the registry (one entry per copy), the leases and the times, all in memory. Its only
  records are the journals (`delivery/copy-journal.ts`) and the park records.
  - `hold` places the target, shares one start between holders of a copy (it aborts only when every holder has
    gone), then verifies the app through `app-verify/` and answers a lease. The check is reused while the app
    still answers and the last one reached as far; a failed one is run again.
  - Only an app that did not come up fails a hold (`blocksStart`). A sign-in or page that fails leaves a lease
    with a verdict, and `signedIn` false: a dev login that could not run (`SignInStep.Setup`) is no sign-in, so a
    caller that needs one checks `signedIn`, never only the verdict.
  - A standing lane copy is run in, never cut or removed here, and is parked and woken under its batch. A copy the
    runtime made (`copy-cut.ts`) is cut at a commit, journalled first, and parked under its own copy id.
  - A task with no standing copy is cut at its branch's tip. A made copy whose ref has moved, or that a standing
    copy now replaces, is retired and cut again only when no other lease holds it; a held one is served as it is.
  - `quiesce` ends a start under way, waits out every lease, stops the app and its containers, and refuses
    holds until `resume`; delivery calls it around a copy's retirement. `retire` tears a made copy down and
    removes it.
  - An onboarding target carries `file`, a draft 10db.json laid over the project's for that copy (`onboardingProject`):
    its setup, app, sign-in and teardown. Its commands are not recorded as the project's runs, and an earlier copy
    never serves it (`placeMade` retires one first). No compose project name is set for its commands: a copy-aware
    start may rely on the file's own `name:`; Notice's guard and `copy-docker.ts` are what protect the builder's stack.
  - A made copy runs `repoFile.actions.setup` once per cut, before its app first starts (`AppPhase.Setup`); a failed
    setup fails the hold at that phase. `HoldOptions.onLog` is told the log of the setup and of the start, and
    `onPlaced` the made copy as soon as it exists, so a caller can look at it when the hold fails.
  - `retire` answers the `RetiredCopy` it removed (null when none, or when its removal was cut short): what a
    check of what it left behind needs. A copy counts as started from the moment its setup runs, so a failed or
    stopped setup is torn down too.
  - **A proof's teardown is held to what stood before its copy** (`copy-docker.ts`). The project's teardown can name a
    stack that is not the copy's, and `compose up` may reuse one without a trace, so the copy's journal notes every
    container and compose project there is before its first command, and stacks that came up outside it before its
    start. `retireCut` reads the engine against that note, so a stop, an archive and the next daemon's sweep all get
    the same answer: a stack that stood before and now runs from the copy means the teardown is not run; no container
    provably the copy's own, or an engine that can't be read, means it runs without Docker, and may leave the copy's
    stack up for `leftovers.ts` to name. That run names no project, since a run that does is given the project's own
    Docker switch (`daemon/auto-docker.ts`). Not covered: a start that both reuses a standing stack as it was and
    runs a container of its own, a copy that proves nothing, and a daemon whose gate has no sandbox, where nothing
    keeps a command from Docker.
  - **A retired copy's own stack always goes.** With a copy profile `retireCut` removes it before the teardown. Without
    one, and with the project's Docker on, it removes what the teardown left (all of it, with no teardown command):
    only a stack that has the copy's own name and runs from its folder, never one a proof took over. `retire` names
    it in `leftStack`, and a proof still fails its clean-up on it, since a lane's copy has only the project's teardown.
  - `sweep` retires every journal a dead daemon left (`app-copy:`), except a
    share's that `isKeptShare` (`share-copy.ts`).
  - A share's copy holds what its reviewers did in the app, so it is the one made copy that outlives a daemon: its
    journal names the link and generation, and `ready` once its app came up. The next hold runs the app in it again,
    with no second setup, only while that generation is Live. Whoever starts a share over takes the generation out of
    Live first, or a restart part way would bring the old copy back. `retire` finds a share's copy by its journal
    when nothing has held it since the restart.
  - Someone outside uses a share's app, so its copy is filled from its commit and its packages alone (`packagesOnly`: no
    `.worktreeinclude` file, no seeded folder, nothing of Your folder), and its start and sign-in reach no internet host (`servingDeps`).
    Its setup and install keep the project's hosts: they end before anyone is let in.
- `port-held.ts` says whether all that listens at a lease's address is the app the runtime started. A share asks it
  before its door opens and while it is open; every doubt is a no. The ledger samples once a second, so a start
  ends with one `look()`: a server its command left running, or still is, is in the ledger before anyone asks.
- A start command may be the server itself and never return: `pictures/foreground-server.ts` says when it is up. One
  that keeps anything else running beside the server (two servers, a watcher), or starts it from a program that file
  doesn't know (`node dev.mjs`, `cross-env`), is up only once it exits, so in the foreground it runs out of time; one
  that puts them all in the background (`&`) exits and is up.
- `left-server.ts` says when a listener on the app's port is one the start command left in a session of its own, which
  no sample ties to it. The runtime asks once the app is up and again as it ends, and only for a copy it cut: what it
  names joins the ledger, so a stop ends it and `holdsPort` and a lane's browser count it as the app. In a standing
  copy it is never asked and nothing is signalled. `left(target)` then says what answers where the app last ran,
  asked afresh each time, and the Try It panel shows it
  (`decisions/2026-12-24-a-detached-server-is-ended-only-when-it-is-proved-the-copys.md`). It stays silent about an
  app a container serves: a standing copy's containers are its batch's and keep running.
- `copy-cut.ts` makes and removes a made copy; `batch-busy.ts` says whether a lane, gate or ship check of a batch
  runs, which keeps its app from being stopped.
- `budget-rule.ts` is the pure admission rule (`decisions/2026-12-08-copy-apps-share-a-memory-budget-from-the-mac.md`):
  `copyBudgetBytes`, `expectedBytes` and `admitStart`. `hold` and `open` ask it before a start that is not already
  running; a fit reserves its expected bytes at once, so two holds never take the same room. A builder who does not
  fit gets `ask` back and answers with the next hold (`HoldOptions.answer`); work stops idle apps or skips. Memory
  is read afresh before each decision's first look (`readMemory`), and every 5 s while a start waits, which also looks
  again on every stop, lease release and meter sample. `HoldOptions.onWait` gives a waiting builder's screen the
  reason and `startAnyway`, which ends the wait without the room. A hold refused only because it does not fit carries
  `noRoom`, and `untilRoom` waits for a work start to be let in without stopping, reserving or leasing anything
  (pictures' one wait for room).
- `app-meter.ts` samples every running app each 30 s (its process groups' resident memory through
  `load/culprits.ts`'s snapshot, its containers through the engine) and keeps the peak of a start's first two
  minutes as the project's `app-cost:` setting. `app-idle.ts` says when an app has gone unseen long enough and words
  the one notice a stop leaves. A Preview window is reported through `seen` each minute; `refusesStop` names why an
  app is not stopped (lease, Preview, a live run of its batch).
- `admitPass` / `releasePass` are the budget's door for a pass's own app, which the pass runs but the runtime counts: an admitted start reserves its expected bytes in `inUseBytes` until the pass's app stops. A task of a pass is shown in the pass's app wherever it answers now (an entry follows the pass's `app_url`) and never starts a second one.
- A QA lane's hold carries `ledgerPath` (the ledger of the app's processes) so the lane browser can tell the copy's
  own app from any other server on its port (`lane-browser/AGENTS.md`). A pass's task gets its pass's ledger
  (`passLedger`, read at each lease), null while that app is not healthy
  (`decisions/2026-12-11-a-pass-qa-step-drives-the-passs-own-app.md`).
- A Docker-enabled non-pass task app also captures its one exact Compose web publication after start, whether its
  app command is an action or comes from a copy profile: project, copy real root, engine socket, full container id,
  nonempty service, private TCP port and the assigned
  `127.0.0.1` host port. `AppLease.holdsPublisher` only rechecks that captured launch and returns false after the
  lease ends, the entry stops or any field changes; a profile additionally fixes the service and private port. A
  later lease never discovers a replacement
  (`decisions/2026-12-21-a-signed-in-qa-browser-follows-one-compose-publisher.md`).
  The app must actually answer at the assigned numeric `127.0.0.1` origin. An explicit or observed Compose
  publication that cannot be proved is carried as `publisherRefused`, distinct from an ordinary host app, so
  automated sign-in and capture stop while process-ledger reach stays available. Each proof use rereads the
  project's Docker switch; a stop or permission loss during an engine read cannot reopen the launch.
  An action that prints a different port must also have no Compose publisher on that port before
  it can use the host process path. Explicit Preview clears its last copy session and writes a fresh
  one for the desktop only after checking the publisher and cancellation again.
- `expect(target)` is `admit`'s rule run dry: the bytes a start is expected to take (`expectedBytes`) and the measured
  time (`coldMs`/`warmMs`). Try It and Open the App say it beside their buttons.
- `open(..., how)`: for `preview` the runtime runs `signIn` with the copy as the site (the Preview window reads that
  copy's cookie file) and answers the plain address; for `browser` it answers the dev login's address.
- A task with no standing copy is cut at its branch's tip, else `refs/remotes/origin/<branch>`, else the commit it
  landed as, else its base, unless a pull request still waits to merge: the base has none of its work then, so the
  start is refused. A scratch copy (`project-app.ts`, Open the App; `GET`/`POST /projects/:projectId/app`) is
  cut at the base branch's tip, falling back to HEAD; the pass that its first note opens does not take it over, so it
  stops by idleness or Stop.
- `resources()` lists a pass's app too (`refusesStop: pass`, its reserved bytes). `POST /app-runtime/stop` stops one
  app, or is a 409 with the refusal in words.
