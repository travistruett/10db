# apps/daemon/src/review-preview

What a review link builds and serves on the Mac (review loop spec "3.3 Which ref a link follows", "3.4 The
preview adapter", "3.5 Rebuild and generations"). Built: the review commit, the guest build and server.
Designed: promotion, Held and Draining (R3).

- `review-commit.ts` (`makeReviewCommit`, `reviewRef`): a generation's commit is what Sign Off would put on the
  pass's branch for the page now, kept by `Git.keepReview` at `refs/10db/review/<link>/<generation>`. It runs
  as a job under the project's delivery key (`jobKey(..., JobQueue.Cut)`), which serializes it with Sign Off,
  take-out, discard, Close Pass and Abandon, so none of them lands or deletes between its fold and its read
  of the layers. A turn's end (`runner/pass-turn.ts`: its holds kept, then `keepTurnWork`), the commit tool's
  early keep and the runner's fold before a message are not under that key and may run meanwhile. By the
  spec's table: a page out of its pass, or a pass not Open, is `none`; a signed-off page, or one with no kept
  commit, is the tip with no layers; an open, unsigned page folds its hand edits (skipped while Your folder is
  off the pass's branch: `PassFolderOffBranchError` is caught and the kept commit stands), reads its kept
  commit, then reads `sharedNeeded` once, with no wait before the layers are picked from it: a needed hold
  open in another page's turn is `waits`; else each unlanded shared change up to `upTo` in number order,
  passing over what `landSharedChanges` passes over (an empty or dropped change, a drop) but laying on one
  the page's own open turn kept (the commit tool's `keepHold(..., { keepOpen: true })`), then the kept commit's
  page files (`filesChangedBetween(tip, kept)` through `pageMatcher`), as `signOffSteps` steps 1 to 3 do.
  The commit's trailers `10db-kept` and `10db-turn` (`none` when null) name its kept commit and the page's
  last settled turn of its run (`throughTurn`), and are read back from the commit: a ref that exists, made
  before a restart, is answered with the facts it was made from.
- Nothing else makes a ref under `refs/10db/review/`. The link that made one removes it when its generation
  ends (`Git.deleteKeptRef`), with its worktree (`Git.removeWorktree`).
- Unknown 11, measured 2026-11-28 on an M2 Pro (10 cores, 32 GB), Apple Git 2.50.1, pnpm 12.16.1, on a clone of
  this repository: a pass branch with two pages' kept commits (`Git.keepWork`) and one unlanded shared change
  (`Git.chainCommit`), each page's review commit (`Git.keepReview`) in a detached worktree
  (`Git.addDetachedWorktree`), `pnpm install --frozen-lockfile --offline`, then
  `pnpm --filter @10db/desktop build`.
  - The review commits built where the folder did (exit 0), and a page whose file imports the shared change
    failed with that change left out (rolldown `MISSING_EXPORT`): the shared layer is what makes it build.
  - One build: 13.4 s wall, 2.98 GB peak resident (`/usr/bin/time -l`, the largest child). Two at once: 13.1
    and 14.2 s, 2.95 and 3.02 GB each, 14 s for the pair. The offline install: 2.1 s.
  - A worktree with its install: 1,485,528 KB by `du -sk`, 1,354,284 KB of it `node_modules`, which pnpm
    clones from its store on APFS, so `du` counts blocks the store shares: an upper bound.
  - The Next app was not measured here: `create-next-app` in scratch, and a clone of a Next project on this
    Mac, were both refused by the unattended run's auto mode. Unknown 16 below measured a hand-made one.
- `guest-preview.ts` (`createGuestPreview`): one build at a time on the Mac (a promise chain; one still
  waiting answers at once when its link ends). Each step writes the generation's row first: Building with
  the worktree path, then the review commit's detached worktree at `<worktree root>/review/<link>/<n>`
  (whatever an earlier try left there removed first), its `node_modules` through the delivery
  `dependencies.refresh` (the copy template's clone, else the sandboxed install; nothing seeded from Your
  folder), `builtAt`, the port and host, the cookies. The commands, Docker and adapter are the link row's,
  stored at Create. The build gets the project's rules; start, sign-in and teardown get none
  (`guest-run.ts`), and each command's group goes in a ledger (`preview/preview-ledger.ts`).
  - Liveness is the link's route answering below 500 within 60 s (`guest-http.ts`, its own probe); with
    `framing: app`, an `X-Frame-Options` or a `frame-ancestors` that doesn't admit the link's shell origin fails
    it with that reason. The shell origin, here and in the guest's environment, is `reviewShellOrigin` of the
    connected router's address (`routerAddress`), so a loopback router's scheme and port match. Then the bind check, then the sign-in: `guestLoginCommand`'s output (a 0600 log,
    removed once read) through `parseLoginUrl`, that address fetched on the guest's own port, at most 5
    redirects on its origin, each `Set-Cookie` kept without `Domain`, the last of each name, and checked
    with the door's `DoorCookies` rule, since one bad entry would stop every later table write. After sign-in,
    the selected route must answer below 300 with those cookies; at most 5 redirects may stay on the guest's
    origin. The same serve path runs this check for an initial build and a recovered guest.
  - A failure stops the server and removes the worktree, not the ref; an abort (`end`, `stop`) leaves the
    worktree to `end` or to the next build. The caller (`review-links/`) sets the generation Live or Failed.
    A throw anywhere in a build, a start or a sign-in is a failure of that step, never a rejection: a
    server is never left running unchecked, and the daemon's unhandled-rejection exit is never reached.
  - `guestRun` answers within 10 s of its abort or timeout even when the gate's run never settles (a
    process that left the group holds its output open): it ends what the command's ledger saw and answers
    stopped or timed out, so a stuck build can't hold the queue, `end` or a teardown.
  - An exit while serving is restarted within `restart-budget.ts`'s budget (each failed try counts), on the
    last port when it is free, signing in again; every successful restart, and every start again at
    `resume`, calls `onMoved`, since the door's table needs the new cookies and maybe the port. Past the
    budget, or on a failed bind check (every 30 s on the injected clock), the server is ended, its worktree
    kept, the teardown run with Docker on (a container would keep the port), and `onLost` fires. A
    stopped server gets SIGTERM, its group's kill 3 s on, then the ledger's end.
  - `end` aborts the running build or sign-in and waits for it, waits for a loss in flight, stops the
    server, runs `guestTeardownCommand` (2 minutes; a failure is logged and passed over) while the
    worktree exists, unless a loss already ran it and no server started since (a teardown already
    running is joined, never started beside it),
    removes the worktree, deletes the review ref and the logs, then marks the generation Ended. Each step
    is skipped once done, so a failed `end` is safe to repeat. `stop` aborts builds and ends every server.
    A folder at the worktree path is removed by hand only when git lists no worktree there.
  - `resume` relies on the daemon's start having reaped every ledger an earlier daemon left (the lane
    ledger sweep), and removes the sign-in logs a stopped daemon left (a failure to is logged). It waits for the first `onLost`
    listener, then for each generation, one at a time and each on its own (a throw is that one's
    `onLost`): Building is set Queued; a Live generation of a Creating or Ready link starts again in its
    worktree (steps 3 to 5, no build), the teardown first with Docker on; a gone worktree is `onLost`,
    and a start that fails is a loss (the teardown run with Docker on, then `onLost`).
  - A review worktree's pin persists under `reviewWorktreePinKey(generation)` (`daemon/checkout-pins.ts`,
    found by `findReviewGenerationByWorktree`), so the gate's `gitDirs` trusts it after a restart. The row's
    `worktree` is a real path, written before the worktree is made and cleared after it is removed.
  - `GUEST_DISK_FLOOR_BYTES` is 3 GiB: twice unknown 11's worktree with its install, rounded up.
- `bind-check.ts`: `lsof -nP -iTCP -sTCP:LISTEN -iUDP -a -p <pids> -F pPn`, parsed by a pure function. With
  Allow loopback the gate's Seatbelt profile (srt 0.0.81) allows `network-bind` and `network-inbound` on
  `*:*` and holds only outbound to loopback, so the kernel doesn't keep a guest's listener off the
  network. The check guards a server that isn't working to evade it; it is not a boundary against one
  that is. Any lane or gate with Allow loopback can already bind `0.0.0.0` the same way, which predates
  review links and is not this module's to close.
  - Every socket of the server's tree (its group and its descendants) that receives from anyone (a TCP
    listener, or a UDP socket with a port and no peer) must be on `127.0.0.1`, `[::1]` or `localhost`, and
    a TCP listener of the tree must hold the guest's port (srt's own proxy listens in the tree too). An
    unreadable or failed reading fails. An unconnected UDP socket the kernel bound on its own (a `sendto`
    with no `bind`, as a statsd client sends) reads as one bound to `0.0.0.0` and can't be told from it,
    so it is judged too, and a server with one fails the check.
  - A stray, a process that may have left the tree (a new session and a second fork hand it to launchd),
    is one whose line up to launchd started no earlier than the generation's line (`strayLine`), kept
    across restarts, so one that left during the build or an earlier run counts. The line is when the
    generation's row was made; for a row made before this boot (`sysctl -n kern.boottime`), since nothing a
    guest ran survives a reboot, it is the first launch of its server in this boot, taken at `resume`
    before its teardown and serve and kept in its log folder (`stray-line.json`) for a later daemon of
    this boot. Else every launchd child of the login (`rapportd` on `*:65247`, AirPlay Receiver on
    `*:5000` and `*:7000`) would break the link after a restart. A boot time or kept line that can't be
    read keeps the row's line. No program is spared: `ps` shows the name a process gives itself, and
    Apple's folders hold interpreters. A stray's TCP listeners are judged, its UDP sockets not, since an
    app the builder opens uses them for its own traffic. The cost: a TCP listener beyond loopback of an
    app the builder opens while a link is live breaks the link. Every reason names the program (its open
    `txt` file, read with `lsof` for that pid alone, not the name `ps` shows) and pid that listened and
    where, and for a stray or a Docker holder says it may still be listening: 10db ends only the
    server's group.
  - With `guestDocker` on, the tree need not hold the port; instead every listener on the guest's port
    across the Mac (`lsof -nP -iTCP:<port> -sTCP:LISTEN`) must be on loopback, which catches a container
    published on `0.0.0.0` (Docker Desktop, Colima, OrbStack); none at all fails closed.
  - A process that left the group outlives the group's kill and can hold the start command's output open,
    so its run never settles; the stop then ends what the ledger saw, which may not include it.
- Unknown 16, `next build` in a review worktree, measured 2026-11-28 on the same Mac: a hand-made Next
  16.3.7 app (React 19.3.1, the App Router, no `next.config`), committed, `Git.addDetachedWorktree`, its
  packages linked from pnpm's store, then `guestRun`'s build phase under the gate's sandbox with no hosts
  and a hand-made `.env` in the worktree.
  - It builds (exit 0, 3.3 s) into `.next/` in the worktree, which the sandbox lets it write. The
    worktree with `node_modules`: 335,816 KB by `du -sk`.
  - `.env` is refused (`EPERM`); Next prints "Failed to load env from .env" and goes on. `.env.guest.example`
    is readable: `set -a; . ./.env.guest.example; set +a; next build` put its value in the page, and the
    `.env` value never reached it. (Creating a new `.env.production` in the worktree was allowed.)
  - `next/font/google` fails the build: the sandbox refuses `fonts.googleapis.com` unless the project
    allows it (the gate's blocked-host note names it), or the font is self-hosted with `next/font/local`.
  - The `@next/swc-*` binary must be installed: without it Next fetches it from `registry.npmjs.org`,
    which a guest build with no registry host can't reach.
  - The workspace root: the worktree holds its own lockfile, so Next takes the worktree and warns of no
    other. No telemetry host was refused (telemetry was off on this Mac).
- The review commit's hand-edit fold, kept-ref reads and `keepReview` run in the pass's checkout (`passCheckout`: its copy once the batch has one, else Your folder).
