# apps/daemon/src/review-links

This Mac's connection to its review router (Connect This Mac, Test and Disconnect) and its review links (spec
"2.3 `cloudflared`", "3.1 Share", "3.6 Link states", "5. Revoke, retention and operations"). Built.

- `control-client.ts` (`createControlClient`): one function a control call (`POST /installs`, `PUT /door-key`,
  `DELETE /install`, `POST /check`, `GET /mail`, `POST /mail/ack`, `POST /links`, `PUT /links/<label>`, whose
  404 is `RouterLinkGoneError`, and `POST /links/<label>/check`), each through `outboundFetch` with a 10 s limit (`GET /mail` 120 s, for a backlog), sending and parsing the
  contract's schemas. A throw, a timeout, a 5xx or an answer of the wrong shape is `RouterUnreachableError`
  (502); a 4xx is `RouterRefusedError` (409) with the router's words and status; Cloudflare's error 1102 (a
  503 with `cf-error-type: 1102`) is `RouterCpuLimitError`. The address must be `https`, or `http` whose name
  resolves only to loopback addresses (`RouterAddressError`, 400): the schema lets `*.localhost` through by
  name, so the client checks the addresses and calls through `pinnedFetch` (`../outbound`), which connects only to
  them, each in turn, while the URL and `Host` keep the name the Worker picks its control API by. Node's `fetch`
  drops a `host` header, and `localhost` resolves to `::1` first on a Mac. The control token is read from the Keychain for each call
  and used only when its `rc1.<install>` is this install's: another 10db on the Mac may have connected since
  (`RouterTokenMismatchError`), and Disconnect then leaves its install and secrets alone. A key or token
  outside visible ASCII is refused before the call, and a failed fetch is named by its timeout or socket
  code, never its message, which can quote the header.
- `router-settings.ts`: the four `review.*` `app_settings` keys (address, install, domain, the tunnel's
  hostname), saved and cleared in one write. No secret is ever here.
- `router-connection.ts` (`createRouterConnection`, made once in `daemon/start.ts`): Connect, Test and
  Disconnect run one at a time (409 "Busy"). Connect refuses a connected Mac, checks the address, runs
  `Tunnel.prepare()` before anything is made at Cloudflare, then `POST /installs`, writes the control token,
  the tunnel's token and a fresh 32-byte door key to the Keychain, `PUT /door-key`, and saves the settings;
  any failure after the install is made deletes it (with the answer's own token) and removes each item it
  wrote, and an undo that fails names the install left at the router. The setup key is never stored or
  logged. Test holds the road and calls `POST /check` until it is ok or 20 s have passed on the injected
  clock, 1 s apart; only the first call hashes a password, so only it reports `cpu_limit`. The door's 401
  is `door_refused`, a 502, 530 or no answer at 20 s `tunnel_down`. While every answer is 522 (a new tunnel
  name Cloudflare's edge hasn't reached yet, for up to five minutes after Connect) it waits longer, then answers
  `tunnel_not_reached`: 60 s for the window's Test, which holds a request open, and 330 s for the setup's own. `road-wait.ts` (`createRoadWatch`) holds that rule for Test and the
  links' road check alike. Connect is refused while a link row is
  neither Ended nor Failed. Disconnect, with `disconnecting()` true throughout: one mail pull, `endLinks()`,
  the road's `idle()` (10 s at most), `DELETE /install`, the Mac cleared whatever the router said (it says
  what was left in Cloudflare when it couldn't be told), then `endLinks()` again for a racing Create.
- `shipped-router.ts`: the router build this 10db was made with (`router-build.json` beside the bundle, from
  `scripts/build.ts`; from source, the router's own script) and `routerIsOlder`. `RouterConnection.build()` asks `GET /build`
  for the deployed one each time the Review Links card opens: a 404 is a router older than the call, and no answer is
  `older: null`, which shows nothing. It never refuses a link or changes a Test.
- `router-setup.ts` (`createRouterSetup`; routes `/review-router/setup`, `this_mac` alone, since the sign-in comes back to
  this Mac's localhost; the read included, as it answers the sign-in's address) is Set Up Review Links: `cloudflare-sign-in.ts` (OAuth with PKCE, back to
  `127.0.0.1:41976`), `cloudflare-account.ts` (finds the router, sets its key), then `connect` with `keyJustSet`, which tries a refused
  key again for a minute while it spreads, and a Test. The access token is in memory only: every way out revokes it, before
  the router hears anything. A failure carries Cloudflare's status and code, never its body
  (`docs/architecture/decisions/2026-12-22-one-sign-in-to-cloudflare-connects-this-mac-to-its-router.md`).
- `links.ts` (`createReviewLinks`, made in `daemon/start.ts`'s review road; the routes `/review-links` pass only
  `this_mac` and `device`). Create's refusals are 409s, in order (`shareCheck` runs the same function, which
  answers a code and a sentence for the dialog; a stakeholder check is Create's alone): Disconnect running ("Busy"), no router, no gate
  sandbox, not a page of an open pass, no command that starts the project's app in a copy (`copyStartCommand`) or no Allow loopback, the disk under
  `SHARE_DISK_FLOOR_BYTES`, three links Creating, Ready or Broken; a `stakeholderId` that names no person is a 404. Then `POST /links` (a 502 leaves no row); one
  write checks Disconnect, the connection and the cap again and stores the row, or the router is told `ended`.
  The secret (`link-secret.ts`) is never stored, only its hash; the address that holds it in its fragment is
  kept in `review_links.url` (null once the link has ended or failed) and leaves the Mac only through
  Create's answer and `GET /review-links/:id/url`. It is in no DTO, event, log line or notice.
  - Replace address (the New Link operation, with a fresh secret, address and epoch + 1), End Sessions (epoch + 1) and Extend
    (`extendedExpiry`; one that moves nothing writes nothing and calls nothing) each run in the link's queue:
    refused 409 for an Ended or Failed link and during Disconnect, one write, `refresh()`, then `PUT /links/<label>`. A `PUT` that can't be sent leaves the link owed (`RouterUnreachableError`, the change is
    kept; any other failure, a refusal included, leaves it owed too); a 404 ends the link, and so does a 401
    (the install is gone; a changed control token goes through Disconnect and Connect, which end every link). What is owed, and every Creating, Ready or Broken link, is sent again
    (epoch, hash and expiry, read inside the link's queue) at `start()`, at each tunnel `onRunning` and each
    minute while owed.
  - `revokeAll` revokes each unended link in turn and answers the rows; a Create whose row is written after one
    began stores it Ended. A link turning Broken posts one notice keyed by the link (`broken-notice.ts`).
  - The job, one a link, rereads the row after each step: the review commit (`waits` tries again at the pass's
    next `pass.turn_ended`, a move of its state, its close or settling, or the page leaving it), `SharedApps.start`,
    one write makes the generation Live, a hold on the road, `refresh()`, `PUT` generation 1, the road check (1 s
    apart for 20 s on the clock, 330 s while it sees only 522, a new tunnel name's answer), Ready. A failure before Ready is
    Failed, cleaned up at once in order: the write, `refresh()`, the hold, `SharedApps.end`, the router told.
  - **Start Over** (`startOver`, `POST /review-links/:id/start-over`) gives a Ready or Broken link a fresh copy of the same
    snapshot, at the same address: the review commit is made once, since the link outlives its pass. One write takes the generation out of Live first, so a daemon that stops part way makes a
    new copy and never serves the old one; then `refresh()`, the copy removed, and the job above,
    without the road check. Notes and the link's limits stay. A failure leaves it Broken, never Failed: it can be started over again.
  - The door counts a link that leaves its table and comes back from zero, so `doorLinks` begins a new count for one the last
    table did not hold: what was counted joins `bytes_used`.
  - Broken: a Ready link whose app was lost past its restarts, whose Start Over failed, or whose entry the door's schema refuses.
    It leaves the table, lets go of its hold and loses its copy (`SharedApps.clear`); its review commit and notes stay.
  - A Ready link whose app is not serving at this moment (a restart, a wait for memory, the daemon just started) is still Ready;
    its DTO says `progress: starting`, and the door answers its reviewer with the asleep page.
  - Revoke and expiry: Ended in one write, `refresh()`, the answer; then the hold, `SharedApps.end` and the
    router told. A 404 or 401 (its install deleted) counts as told, and so does no router connected; any other
    failure is tried again by the tick after a wait that doubles from a minute to an hour. Ending steps run one
    at a time per link. The router is marked told only once every generation has ended, since retention deletes
    told rows.
  - The tick (each minute on the clock, at `start()`, and a timer at the nearest expiry): expired links end; a
    new UTC day refreshes the table; an Ended or Failed link's generations are ended and the router told.
  - `start()` runs once the daemon's own listener is up, since a share's start asks the daemon's routes. A Creating
    link's job runs again; a Ready one whose generation is Live has its app run again in the copy it had (`wakeApp`), and
    takes the job again when a Start Over was cut short. `stop()` aborts the jobs' waits and is final: a `start()` after it does nothing.
  - `endAll` (Disconnect's) ends every link on the Mac, tells the router nothing, and marks told each row whose
    clean-up finished; the tick cleans up the rest, then marks them told with no router to tell.
- `door-links.ts` (`doorLinks`): the tunnel's source, `serve`d by `createReviewLinks`. One entry for each link
  that is Ready, or Creating with a Live generation, before its expiry, and whose app `SharedApps.serving` answers for
  now: the port, address, `Host` and cookies come from there alone. Its shell origin is `reviewShellOrigin` (contracts). A door start carries the door's
  count into `bytes_used`, a new UTC day clears it, in one write before the entries; each entry is parsed
  alone as a one-link `DoorTable`, and one that fails makes its link Broken and is named to `broke`. The door's `used` lines set
  `bytes_run` when their `quotaFrom` is the row's, compared as an instant.
- `mailbox.ts` (`createMailbox`, made in `daemon/start.ts`'s review road): pulls `GET /mail` at the door's
  `mail` line, the tunnel's `onRunning`, start and every 15 minutes, one pull at a time (a call during one owes
  one more), only while connected with a link row. The envelope is read loosely and each note on its own: an
  unreadable id is counted and never answered; then `malformed`, `unknown_link` (by label, in the Mac's rows),
  an id already stored is `applied` with no write, `over_limit` (8 notes a Send, 50 Sends a link, counted from
  the Mac's rows; the hourly rate is the router's alone), else one write, `late` when the link has Ended. One
  `POST /mail/ack` answers the batch; a full batch of 400 pulls again. Its log line has counts and a pull id,
  never a note's text, route or pick. Disconnect awaits one pull, 10 s at most (`pullMail`). After each timed
  pull, an Ended link the router was told of is deleted with its notes 30 days after it ended.
- `feedback-card.ts`: a link's one Feedback card (`raiseFeedbackCard` in the write that stores a note, `settleFeedbackCard`,
  `applyFeedbackAnswer` for `InboxService`'s `onFeedbackAnswerInWrite`). It is found by `detail.linkId` among open
  Feedback cards; a first note opens it (`inbox.opened`), later ones rewrite its title and `detail.notes` in place.
  Its title and body hold counts, the reviewer's name and the page label, never a note's words: `/inbox` is read by screens
  and by an agent's `inbox` command, so words live only on `GET /review-links/:id/notes` (builder-only) and
  inside `reviewNotesFence` on a Send or Make Task. Make Task files one task parked in the Icebox (made if missing) with the page task's areas
  the project still has, the notes in a fence kept under `TASK_MESSAGE_MAX_CHARS` (the newest that fit, then a line
  saying how many more are on the card), and its id in `detail.taskFiled`; only the builder answers the card
  (`InboxAnswerRefused` otherwise). Dismiss and Make Task close every open note and leave the answer to say who
  decided. Either with no note left is a `ConflictError`. `feedbackForMessage` counts or resolves the
  card as the builder sends, and raises or recounts it if the runner refuses an undelivered message.
  Retention resolves the card in the write that deletes the link. `note-dto.ts` turns a stored note into
  `ReviewNoteDto`, without the pick's selector or box. `scripts/seed-review-notes.ts` seeds a Ready snapshot, an Ended link, two notes and the card
  for the e2e.
- Known, not fixed: one note that throws in the mailbox's write stops the rest of that pull (the router offers them
  again at the next pull); and the answer's reply to Make Task or Dismiss is the card as the service wrote it,
  before the task's id was added to its detail.
- **Nothing is cleaned up at the daemon's start.** The three items are in the login Keychain under service
  `10db`, which every daemon on the Mac shares, while the settings are one data dir's: a start that removed
  "items with no settings" would delete the installed app's secrets. A Connect that died half-way is healed
  by the next Connect, which overwrites the items.
- The `onRunning` resend is wired in `start()`, but `test/review-links.test.ts` drives the resend through the
  one-minute tick: its idle `cloudflared` can't fire `onRunning`.
- `test/review-links.test.ts` runs links through the same road and the real app runtime, with a pass's page, the unsandboxed gate and
  a small Node server as the project's app: Ready, a restart, a crash, Start Over, Broken and mended, Revoke mid-start,
  expiry, a daemon restart mid-start and while Ready, a failed start and Disconnect.
- `test/review-road.test.ts` runs Connect, Test and Disconnect against the router's stand-in (its own
  process), the real door and the tunnel's supervisor with an idle process for `cloudflared`, and holds the
  router's proxy guards through it. `test/review-road.live.test.ts` repeats it against a deployed router with
  the pinned `cloudflared` when `TENDB_LIVE_REVIEW_ROUTER` and `TENDB_LIVE_REVIEW_SETUP_KEY` are set.
- `crops.ts` takes a picture of each picked element, or of the box drawn in it (`PageCamera.crop`), one load at a time. The mailbox stores
  a new in-time note with a pick, on a serving link, as `pending` and wakes it; `wake()` at start takes up what
  a stopped daemon left. A link keeps its newest eight Pending notes. The note's route is the reviewer's string:
  `routeUrl` is the only thing between it and the browser, and the picture is kept under the link's own route,
  never the note's. `links.ts` calls `cancel(linkId)` before a link's app ends, when it starts over and when it breaks, so
  no load meets a port another process has taken. Logs name a note by its id and the outcome only.
  A browser that is `off` is not prepared yet: crops ask for it (`prepare`) and wait up to 60 s as for a fetch.
  `cancel` waits for the load it aborts, which may sit behind another shot's deadline (up to about 100 s).

## The review road

- The review road is four modules: `review-door/` (a process of its own under the gate's sandbox, importing no
  daemon module), `review-tunnel/` (the pinned `cloudflared` under its own Seatbelt profile), `review-links/`
  (Connect This Mac, Test, Disconnect and the links) and `review-preview/` (a link's review commit and the
  app it serves). `/review-links` passes only `this_mac` and `device`. `~/.10db/review-door`, `~/.10db/review-tunnel` and `~/.cloudflared` are
  protected reads (`sandbox/protected-reads.ts`). `POST /review-router/connect`, `POST /review-router/test` and
  `DELETE /review-router` do too; only the sign-in, `/review-router/setup`, is `this_mac`'s alone
  (`docs/architecture/decisions/2026-12-26-a-paired-device-connects-review-links-and-keeps-the-mac-awake.md`). The daemon holds no Cloudflare API token
  (`docs/architecture/03-trust-boundaries.md` §4.15).
