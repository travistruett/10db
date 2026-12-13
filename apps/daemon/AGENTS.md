# apps/daemon

The 10db daemon: the only database writer. It serves the UI over loopback HTTP and WebSocket,
serves agents over MCP, and runs Claude Code sessions and, for a `codex_signin` account, Codex sessions through
`codex app-server` (`sessions/codex-*.ts`).

- `src/env.ts` is the only module that parses or validates environment variables; `src/main.ts`
  hands it `process.env`. Every variable is in `.env.example` with a comment. Errors name variables
  and problems, never values. `main.ts` exits 4 with one line on an `EnvError` or a `WorktreeRootError`,
  and the desktop supervisor stops instead of restarting into the same refusal.
- `TENDB_BENCHMARKS=off` keeps a daemon from reading the Artificial Analysis key and from calling AA
  (`aaKeyReaderFromEnv`: the sync records `no_key`), and with it from reading OpenRouter's scores and speeds
  (`daemonOptionsFromEnv` leaves `openRouterSync` off). Only the installed app's daemon syncs; the e2e web
  server, the live acceptance daemon and `scripts/dev.sh` set it (`dev.sh` as a default, so
  `TENDB_BENCHMARKS=on pnpm dev:window` turns it on for one run, as it does `TENDB_SLACK` and `TENDB_JUDGE`), and `tests/repo/src/benchmarks-off.test.ts`
  checks they do. A new launcher of a throwaway daemon sets it too.
- `TENDB_PARENT_STDIN=1` makes the end of stdin mean the shell is gone: `main.ts` listens before `startDaemon`, exits 1 if it
  ends while starting (nothing is serving, and an open migration rolls back), and stops as for SIGTERM once serving.
- `TENDB_CATALOGUE=off` keeps a daemon from fetching the model catalogue from models.dev
  (`catalogueSync` in `daemonOptionsFromEnv`); the stored copy and the release snapshot are still read. It also turns
  off the account-list refresh that follows each fetch, so a daemon test never spawns a probe.
  The e2e web server, the live acceptance daemon and every daemon test that spawns the entry with its own
  environment (`test/crash-recovery.test.ts`, `parent-death`, `bundle`, `refused-config`) set it, and
  `tests/repo/src/benchmarks-off.test.ts` checks they do. `scripts/dev.sh` leaves it on, so `pnpm dev` sees
  real data; the fetch is one daily GET with no key. A new launcher of a throwaway daemon sets it too.
  `DaemonOptions.catalogueSync` is off unless given, so an in-process test harness never reaches the network.
- `TENDB_CATALOGUE_SNAPSHOT` (an absolute path; `catalogueSnapshotFromEnv`) names the catalogue file read when none is
  stored, instead of the one beside the bundle. `startDaemon` rebuilds the model profiles from the catalogue it holds
  (stored, else snapshot) before it returns, whatever `catalogueSync` says, so a daemon that never fetches still plans
  and launches on real models. Every launcher that sets `TENDB_CATALOGUE=off` also sets this to
  `test/fixtures/catalogue.json`, and `tests/repo/src/benchmarks-off.test.ts` checks it.
- `TENDB_JUDGE=off` keeps a daemon from reading any OpenRouter account's key and from calling OpenRouter (`judgeOff` in
  `daemonOptionsFromEnv`; every decision then keeps today's rule), and keeps the OpenRouter sync (`benchmarks/openrouter-sync.ts`) from running. Only the installed app's daemon asks models;
  the e2e web server, the live acceptance daemon and `scripts/dev.sh` set it, and
  `tests/repo/src/benchmarks-off.test.ts` checks they do. A new launcher of a throwaway daemon sets it too.
- Every outbound `fetch` is `outboundFetch` (`src/outbound/`, HTTP/1.1 only; `10db/no-global-fetch` refuses the global `fetch`
  elsewhere in `src`). Its `AGENTS.md` has the rest.
- `TENDB_SLACK=off` keeps a daemon from reading the Slack bot tokens (the daemon's Keychain service, one
  account per workspace, `slack-bot:<teamId>`, `slackBotAccount`) and from calling Slack (`slackOnFromEnv`; `DaemonOptions.slack` is off unless
  given, so an in-process harness never reaches Slack). Only the installed app's daemon messages people; the e2e
  web server, the live acceptance daemon, `scripts/dev.sh` and every daemon test that spawns the entry set it, and
  `tests/repo/src/benchmarks-off.test.ts` checks they do. A new launcher of a throwaway daemon sets it too. With
  Slack off, the start's Keychain tidy pass leaves every `slack-bot:*` item alone: no workspace was read to judge it.
- Every outbound `fetch` is `outboundFetch` (`src/outbound/`, HTTP/1.1 only; `10db/no-global-fetch` refuses the global `fetch`
  elsewhere in `src`), and a worker thread kills a daemon whose main thread stalls for 15 s (`src/watchdog/`;
  `TENDB_WATCHDOG=off` for a debugger). So a tree a lane, a build or the builder's project can fill is removed
  off the main thread (`rm` from `node:fs/promises`, `removeLaneTempDirAsync`); `10db/no-sync-tree-removal` refuses a recursive
  `rmSync` in `src`. Each module's `AGENTS.md` has the rest.
- Only a bundled daemon runs the monitors that read the whole Mac (the load guard, the disk and memory holds, the
  file-event probe, the hand-made worktree look; `DaemonOptions.monitors`, off unless given): several lanes and
  dev daemons share one machine (`decisions/2026-12-04-only-the-bundled-daemon-runs-the-mac-wide-monitors.md`).
  `TENDB_MONITORS=on` runs them from source; the e2e web server sets `off`. A new machine-wide read goes behind it.
- With monitors on, `TENDB_DISK=off` drops the disk and memory holds and `TENDB_LOAD=off` makes the load guard
  read an idle machine.
- `slack/` is the only module that calls Slack: `createSlackClient` takes an injected `fetch`, token reader and
  `Clock`, reads parse with zod, and a `SlackError` names the method and a code, never the token. A client belongs
  to one workspace (`stakeholders/slack-clients.ts` makes one per signed-in team). Reads are GETs and
  writes JSON POSTs. `stakeholders/` holds the pure texts and rules around it (compose, escape, scan, read a reply,
  read a conversation); neither module ever sees the token outside `slack/client.ts`.
  A file upload is the exception to JSON writes: `files.getUploadURLExternal` takes query arguments, its bytes go
  to the returned address with no token, and one `files.completeUploadExternal` posts every file as one message.
- `delivery/slack-picture-post.ts` (`createSlackPicturePost`, made once in `daemon/start.ts`) posts pictures to the
  project's Slack channel: a pass's when its pull request exists and its URL is not yet in
  `slack-pictures-posted.<projectId>`, and a finished task's (`announceTask`, from the pictures service's
  `onAfterCapture`, which fires on the task's stored picture verdict) when its newest after picture's id (an
  unsettled one counts) is not the task's mark there. What it posts comes from the verdict
  (`delivery/pr-pictures.ts`; `decisions/2026-11-30-destinations-post-a-tasks-stored-picture-verdict.md`). Linear's
  `ended` comment and the pass pull request's Pictures section read `picturePlan`, `pictureNotes` and `noteLines`: a
  changed route's composites or its before and after, an after-only route's after, a line for the routes that looked
  the same or never settled; a route whose story replayed whole is its one `.gif` whatever its verdict, and one
  whose story stopped says "Steps on `/x`: step N failed: <fixed sentence>" and keeps its PNG. Slack's task and pass
  posts read `slackPlan`, which keeps a changed route's before and after beside its GIF, sends every route's pair
  before any GIF, never half a pair, and names what did not fit
  (`decisions/2026-12-12-slack-shows-a-changed-pages-before-and-after-beside-its-story.md`). A task with only a line
  to say posts it as text. Posts are detached (`void`, own
  catch, the client's own timeouts), one in flight per pass or task, and a failure folds into one Inbox item per
  pass or task (`pictures-to-slack:<id>`). A pass retries at its next push; a task's `retryTasks` runs at start-up,
  when Settings › Sharing is saved and every 15 minutes, and `catchUp` posts tasks done within `MISSED_AFTER_MS`. The
  setting (`slack-sharing.<projectId>`, `stakeholders/slack-sharing.ts`) is cleared of its channel by
  `rebindProjectSlack`; the posted marks are written by no one else. A task posts only when it is Done and its
  after (and its Done time) is at or after the setting's `enabledAt`, set when the switch goes on and cleared when it
  goes off; a setting with none posts no tasks until saved again. A post's words are `delivery/slack-picture-text.ts`
  over `delivery/slack-task-facts.ts`, which reads only rows 10db keeps (the task's Linear link, its runs, review
  rounds, gate evidence, commits and pull request), never git or the network
  (`decisions/2026-11-26-a-slack-pictures-post-links-its-issue-and-says-how-it-went.md`).
- `src/api/` is typechecked by the desktop app too (it imports `AppType`). Code there must not import
  `node:*` modules or `@10db/db`; receive services through the `ApiServices` interface (passed in `ApiDeps`).
- The package entry (`src/index.ts`) exports types only.
- `pnpm --filter @10db/daemon seed:factory "$PWD/.dev/window-data/10db.sqlite"` (from the checkout root, daemon
  stopped; `.dev/data` for `pnpm dev`) seeds three demo projects with goals and tasks in every Factory state
  (`scripts/seed-factory-demo.ts`). Their account is paused with no end, so nothing runs; startup recovery
  re-queues the runs seeded as running.
- Listen on `127.0.0.1` only. The share listener is a second `127.0.0.1` port behind `tailscale serve`, tailnet only;
  `api/auth-matrix.ts` says which credential each route takes on each listener
  (`decisions/2026-11-25-a-shared-mac-answers-on-its-tailnet-address.md`).
- The skill's token reaches only the routes in `AGENT_SKILL_ALLOWED` (`api/agent-skill-access.ts`). A new route goes
  there, naming the skill command that calls it, or into `AGENT_SKILL_REFUSED` (`api/agent-skill-refused.ts`);
  `render-reads.test.ts` fails while it is in neither. `PATCH /projects/:projectId` takes only
  `AGENT_SKILL_PROJECT_FIELDS` from the skill, and a patch that changes the account, backup or a harness needs both
  `expectedAccountId` and `expectedFallbackAccountId` (`api/project-patch-route.ts`).
- A route, project field or judge decision that lets agents do more is named in `api/builder-only-settings.ts` in the
  same commit; only the builder's window or a paired device, sending the builder's answerer header, reaches it
  (`decisions/2026-12-03-settings-that-widen-what-agents-may-do-are-builder-only.md`).
- The review road is four modules: `review-door/` (a process of its own under the gate's sandbox, importing no
  daemon module), `review-tunnel/` (the pinned `cloudflared` under its own Seatbelt profile), `review-links/`
  (Connect This Mac, Test, Disconnect and the links) and `review-preview/` (a link's review commit and guest
  server). `/review-links` passes only `this_mac` and `device`. `~/.10db/review-door`, `~/.10db/review-tunnel` and `~/.cloudflared` are
  protected reads (`sandbox/protected-reads.ts`). `POST /review-router/connect`, `POST /review-router/test` and
  `DELETE /review-router` refuse every principal but `this_mac`. The daemon holds no Cloudflare API token
  (`docs/architecture/03-trust-boundaries.md` §4.15).
- A bearer secret is never compared with `===`: the UI, dev-UI and render tokens go through `same-token/`
  (SHA-256 digests and `timingSafeEqual`), and device tokens through `devices/tokens.ts`.
- `api/app-static.ts` serves the phone's app (`apps/desktop/dist-app/`, built by `pnpm --filter @10db/desktop
  build:app`) for `GET /app/*` on the share listener: a file the build made, else `app.html` for an address with no
  extension, with the CSP (no inline script, `connect-src` the request's own Host over `wss`). The bundle carries it
  as `app/` beside `daemon.mjs` (`scripts/build.ts`); a run from source reads the desktop's `dist-app/`
  (`resolveServedAppDir`). With no build the route answers 404.
- Browser origins: only the Tauri webview's are built in. `TENDB_DEV_UI_ORIGIN` opts one loopback http origin in
  (`decisions/2026-10-29-dev-ui-over-the-factory.md`); a launcher of a daemon a browser UI talks to sets it.
- `pnpm --filter @10db/daemon build [outDir]` bundles everything into `dist/daemon.mjs`, bundles srt's
  command line (`@anthropic-ai/sandbox-runtime`) into `srt.mjs`, copies srt's Java proxy agent to
  `vendor/java-proxy-agent/srt-proxy-agent.jar`, where srt looks before it runs `npm root -g` unsandboxed from
  the gate's checkout, and copies migrations (`drizzle/`) and the
  SQLite addon (`better_sqlite3.node`) beside it. The Tauri sidecar runs the bundle from a directory with no
  node_modules above it, so only one package stays external: `playwright-core`, which reads its own
  `package.json` and `browsers.json` from disk, is copied whole to `node_modules/playwright-core` beside
  `daemon.mjs` and loaded by a dynamic import (`pictures/playwright.ts`) when a picture is first taken. The
  build removes that `node_modules` first, so a stale copy never survives; `test/bundle.test.ts` checks the
  copy's version and that `daemon.mjs`'s directory resolves it.
  `better-sqlite3` is still a daemon dependency: the build copies its addon, and
  `test/crash-recovery.test.ts` opens the database with it directly.
- `pnpm --filter @10db/daemon dev` runs from source with tsx and loads `apps/daemon/.env` when it
  exists. Copy `.env.example` to `.env` to override a variable; `.env` is git-ignored.

## Modules

`src/<module>/` directories are flat; each exports its public surface from `index.ts`, and other
modules import only that (the lint config enforces it). Dependencies point one way:

`slow-work`, `clock`, `log`, `events`, `agent-skill`, `judge`, `slack`, `guard`, `permissions`, `trust`, `sandbox`, `git`, `watchpoints`, `github`, `verify`, `routing`, `picker`, `folders`, `placement`, `knowledge`, `sizing`, `test-value` → `plan-record` → `sessions`, `inbox`, `briefing`, `team` → `session-setup` →
`delivery`, `stakeholders`, `accounts` → `conversation` → `attachments` → `pass` → `pictures` → `mcp` → `screens` → `thread`, `shape` → `chat` → `runner` → `watcher`, `scheduler`, `recovery`, `backups`, `benchmarks`, `self-update` → `daemon` (composition root) → `main.ts`.
`api` depends only on `@10db/contracts` and its own `ApiServices` interface; the composition root
implements it and hands it to `createApp` in `ApiDeps`.

Time comes from an injected `Clock`; never call `Date.now()` or `setTimeout` directly in logic.

The fake adapter (`sessions/fake-adapter.ts`) is the test boundary for Claude Code; daemon tests never call the real CLI.

Each module's notes are in its own `src/<module>/AGENTS.md`. Read the ones for the modules you touch, and
write a module's notes there, not here. This file keeps what crosses modules.

- `accounts/`: account pauses, the monthly cap, readiness and staggered starts (`src/accounts/AGENTS.md`)
- `agent-skill/`: installs the shipped 10db-task skill and links it for Claude Code and Codex (`src/agent-skill/AGENTS.md`)
- `attachments/`: a task's attached files: streamed in, checked for secrets, kept by hash, placed read-only in each lane's copy (`src/attachments/AGENTS.md`)
- `backups/`: the copies taken before migrations and nightly, and how many are kept (`src/backups/AGENTS.md`)
- `benchmarks/`: Artificial Analysis's model list and OpenRouter's scores and speeds, each synced with the builder's own key (`src/benchmarks/AGENTS.md`)
- `catalogue/`: the model catalogue from models.dev and its four rungs (`src/catalogue/AGENTS.md`)
- `chat/`: Sessions' chats: their attended sessions, their builder tools and `@` files (`src/chat/AGENTS.md`)
- `conversation/`: what every conversation shares, and the explore engine that runs Plan's sessions (`src/conversation/AGENTS.md`)
- `daemon/`: the composition root: start-up, wiring and the services behind the API (`src/daemon/AGENTS.md`)
- `delivery/`: batches: cutting, joining, gates, landing and pull requests (`src/delivery/AGENTS.md`)
- `environment/`: the login environment, account secrets and pinned installs (`src/environment/AGENTS.md`)
- `folders/`: gate detection, folder inspection and the routes read from code (`src/folders/AGENTS.md`)
- `git/`: the only module that runs `git`: plumbing, pins, worktrees and pushes (`src/git/AGENTS.md`)
- `github/`: the only module that runs `gh` (`src/github/AGENTS.md`)
- `goals/`: adopting a goal brief, and goal digests (`src/goals/AGENTS.md`)
- `guard/`: the PreToolUse guard: protected paths, hazards and the shell judge (`src/guard/AGENTS.md`)
- `hazards/`: a project's hazards, read from its repository, and claims per copy or project (`src/hazards/AGENTS.md`)
- `judge/`: routine decisions asked of a fast model through OpenRouter, and each decision model's cost and time (`src/judge/AGENTS.md`)
- `keep-awake/`: keeps the Mac awake while lanes run (`src/keep-awake/AGENTS.md`)
- `knowledge/`: the knowledge rules: scope, the context pack and promotion (`src/knowledge/AGENTS.md`)
- `load/`: the load guard that holds work while the Mac is overloaded (`src/load/AGENTS.md`)
- `mcp/`: 10db's MCP tools for sessions: commits, claims, report_pages (`src/mcp/AGENTS.md`)
- `pass/`: a Workbench pass: turns, sign-off, close and the work kept in Your folder (`src/pass/AGENTS.md`)
- `permissions/`: a lane's permission rules (`src/permissions/AGENTS.md`)
- `picker/`: which planned task runs next (pure) (`src/picker/AGENTS.md`)
- `pictures/`: pictures of the builder's app: the pinned browser, preview marks and pruning (`src/pictures/AGENTS.md`)
- `placement/`: where a new task works (pure) (`src/placement/AGENTS.md`)
- `plan-record/`: a Plan's whole record and how it reaches the lanes (`src/plan-record/AGENTS.md`)
- `preview/`: runs a project's preview command while a pass is open (`src/preview/AGENTS.md`)
- `priority/`: CPU priority for lane and gate processes (`src/priority/AGENTS.md`)
- `review-door/`: the review door, a process of its own under the gate's sandbox, and the daemon's host for it (`src/review-door/AGENTS.md`)
- `review-links/`: this Mac's connection to its review router (Connect This Mac, Test and Disconnect), its review links and their mailbox (`src/review-links/AGENTS.md`)
- `review-preview/`: a review link's commit, its guest build and server, and the bind check (`src/review-preview/AGENTS.md`)
- `review-tunnel/`: the pinned `cloudflared`, its own Seatbelt profile and the supervisor that runs the door, then `cloudflared`, while held (`src/review-tunnel/AGENTS.md`)
- `routing/`: the playbook and the router that picks a model per role (pure) (`src/routing/AGENTS.md`)
- `runner/`: runs a workstream step by step: checks, messages and launches (`src/runner/AGENTS.md`)
- `runtime-files/`: the data directory's runtime files and tokens (`src/runtime-files/AGENTS.md`)
- `sandbox/`: the lane, gate and MCP sandboxes (srt and Seatbelt profiles), `lane-writable.ts` (every root a lane can write) and `your-mcp-launch.ts` (the builder's own servers, outside the sandbox, refused when lane-written code is in them) (`src/sandbox/AGENTS.md`)
- `screens/`: Shape's `see_screen`: screenshots of the app (`src/screens/AGENTS.md`)
- `self-update/`: the installed app follows `main` (`src/self-update/AGENTS.md`)
- `session-setup/`: what comes along into a session: instructions, skills, definitions (`src/session-setup/AGENTS.md`)
- `sessions/`: Claude Code and Codex sessions: adapters, launch, repo config and tool calls (`src/sessions/AGENTS.md`)
- `shape/`: Shape (Plan) conversations: ceremony, preview and landings (`src/shape/AGENTS.md`)
- `team/`: the team configuration and each task's step plan (`src/team/AGENTS.md`)
- `trust/`: each session's trust policy, and 10db's judge: the fast path, `crosses_limit` and the grants (`src/trust/AGENTS.md`)
- `verify/`: the gate runner and machine-wide gate slots (`src/verify/AGENTS.md`)
- `watchpoints/`: matches a run's change against the builder's watchpoints, and the notes and briefs about them (`src/watchpoints/AGENTS.md`)
- `watcher/`: flags writes to sensitive paths and strays outside claims (`src/watcher/AGENTS.md`)

### Across modules

- **The security rule.** No process outside a sandbox acts on lane-writable input (a file in a checkout, a
  `PATH` entry or tool variable that names one, a lockfile). Remove a capability rather than check for its
  misuse. Never deny individual secrets inside an otherwise open tree: open only what is needed. Its
  one exception is an attended chat's open read base (`sandbox/open-reads.ts`,
  `decisions/2026-12-08-an-attended-chat-reads-like-claude-code.md`), which reads the Mac but the secrets it names; its
  other exceptions are what the builder approved or installed: the builder's own MCP servers (`~/.claude.json`,
  `~/.codex/config.toml`, their plugins), which run outside the sandbox from the home once approved, and only
  after `sandbox/your-mcp-launch.ts` finds no lane-writable path in them; and a pass's plain commit, push or merge the builder allowed on a card,
  which 10db runs once as the builder would (`git/run-as-builder.ts`: in the checkout's own git dir, a commit or merge inside the gate's
  sandbox, whose hooks then run contained and write only the current branch's ref and reflog, never another ref, a new one or
  the packed refs, and read the identity keys of the builder's global git config (`git/carried-git-config.ts`), never the file; a
  config that signs every commit is refused unless the call says `--no-gpg-sign`, and a reftable checkout is refused
  (`decisions/2026-12-03-an-approved-commit-writes-only-its-own-branch-ref.md`); a push or `gh pr merge` runs outside it with no
  hook; the card says which), and what the builder installed: Claude Code reads the builder's skills and plugins (Settings ›
  Trust) outside the sandbox, and each skill or plugin whose real path a lane could write is left out. Their
  hooks and `allowed-tools` run as in Claude Code (live checks L3b and L3c: the guard doesn't judge a hook's
  rewrite again, and `allowed-tools` skips the card, never a guard deny); a plugin hook starts in its wrapper's
  folder.
- **A checkout file is opened by `openInRoot`.** Read a file a lane can write with `readRepoFileBytesIn`,
  `readRepoConfigFileIn` or `readRepoBytesIn` (`sessions`), which refuse a link at any part of the path in
  the open itself; checks by path before a by-path open can't see a folder swapped for a link and back.
  The root passed is the copy's own root, never a folder below it (a package folder, a `.pnpm` entry): the
  root is resolved by path and trusted, so every part a lane can write goes in the relative path.
  `tests/repo/src/checkout-reads.test.ts` lists every module that opens a file by path, and why.
- A test that needs what no sandbox gives (a setuid `ps`, a short path under the shared `/tmp`, the builder's real home, Seatbelt itself) skips with `SANDBOXED` from `test/fixtures.ts` (`TENDB_SANDBOX=1`) and says why; CI and an unsandboxed `make gate` still run it. A test that starts a daemon process passes it the test's own `TMPDIR` and `GIT_CONFIG_GLOBAL=/dev/null`.
- `createTempRepo` copies a template repository that `test/repo-template.global.ts` builds once per test run with `buildRepoTemplate` and removes after it: a copy is a few file writes, where building a repository takes nine git calls. A change to what every test repository holds (its config, its first commit) goes in `buildRepoTemplate`.
- A session runs in its launch env (the project env plus its account's variables); the gate and the shipping gate get the lanes' allowlist of the project env (the login env with every billing switch stripped), inside their sandbox, and the repo's stdio MCP servers get `PATH`, `HOME` and their approved variables from it, plus the lanes' allowlist inside their sandbox. Nothing from the daemon's own `process.env` reaches a project's commands.

## Stakeholder questions

- `src/stakeholders/` holds the stakeholder-question logic (designed in
  `~/Agents/notes/10db/specs/2026-11-11-10db-stakeholder-questions-design.md`). `triage.ts` routes a question card
  that no explicit route claimed: `InboxService.ask` inserts it `routedBy: 'triage_pending'` with the builder when
  something is wired to run triage (`onQuestionOpened`) and the judge can run (not `TENDB_JUDGE=off`, the master
  switch and `question_route` on), and the callback runs `triage.run` after the write commits. `run` never throws,
  and every outcome leaves pending in one `setInboxRecipients` write (`judge`, `builder` or `rule`) before
  `afterRouted`, which parks the card's sessions through `Runner.parkFor`. A card no longer pending is left as it
  is. The start sweep settles a card a crash left pending.
- A routed question is drafted in the transaction that routes it (`drafts.ts`, `draftOnOpen`; a recipient with no
  Slack contact makes the card the builder's), and `sends.ts` sends it: `afterDraft` sends at once only when
  `holdFor` finds no reason (scan, limit, review, in that order; a person's send mode alone decides review, the first message included), `send` rescans and refuses a hold,
  and the post carries `tendb_send` metadata so `recoverSending` finds a post a crash left in flight instead of
  posting twice. `onCardChanged`, subscribed to `inbox.changed`, closes the send and says why in every thread it
  used (`closing-lines.ts`). With Slack off (`TENDB_SLACK=off`, no token) every draft stays as it is.
- `reply-watch.ts` reads each open send's thread and the DM's top level every minute (and twice at once after the
  clock jumped), on the injected clock. A lone recipient's reply is joined and answers the card through
  `InboxService.answerAs` once a tick finds nothing newer (`quietSince` is in memory, so a restart costs one tick);
  it also posts the reminder, looks for sends left mid-post (`recoverSending`) on every good tick, and keeps the
  connection state (`slack-connection.ts`: `refused` and `none` stop the watch until `reconnect()`, three failed
  ticks make it `unreachable`). With several open questions in one DM a top-level reply is matched by the judge
  (`reply_match`) or by asking "Which one is this for?" (`reply-match.ts`). `timer-watch.ts` returns an overdue
  send to the builder from the wall clock alone, with no Slack (`timers.ts` holds the pure rule).
- A reply is sorted before it answers the card (`reply-kind.ts`, the `reply_kind` judge decision, a rule when no judge
  runs): an `answer` answers as it always did; a `simple_question` is answered in the thread by the answer writer
  (an `auto_answer` line keyed on the reply's first `ts`, so one per question; none from a returned send; only a
  human participant's words are ever sorted); a `builder_question`, or any automated answer that cannot be posted, is put on the send (`asked`) and
  returns it to the Inbox; `chatter` is skipped. `handledThroughTs` is the sorting cursor, `lastReadTs` moves only
  when the card is answered, and the lane is quoted `auto_answer` and `builder_reply` lines with the conversation.
- `bring-in.ts` moves a conversation to a group DM when a participant mentions someone (`moveSend` keeps the old
  thread as `moved_from`, forgets the proposal and approval marks, and counts nobody toward a limit), and `agree.ts`
  settles a conversation with several voices: the judge's `thread_answer` becomes a proposal line with the bot's own
  ✅ seeded, a recipient's ✅ is seen on one tick and confirmed on the next, and disagreement returns the card to
  the builder with no decision. Every line 10db posts about a send carries `tendb_send` metadata (`bot-lines.ts`),
  so a crash between a post and its write finds the line again instead of posting it twice.
- A question card routed to anyone but the builder parks its session at once (`onWaitStart` reads the card again),
  even with another wait open, so a stakeholder's words never reach a live `ask_human` call.

## Tests

- A delivery test starts from a named world in `test/delivery-worlds.ts`: `opened`, `committed` and `shipped`,
  each built through the real pipeline on a `createDeliveryHarness` from the world before it, and each checking it
  got there. The module also holds the helpers those tests share (`commitIn`, `pathOf`, `branchOf`, `checkoutOf`,
  `onOrigin`). A test that needs a state none of them gives adds a world there, not a builder in its own file;
  setup only one file needs, such as a file planted before the ship, starts from a world and passes it on as `from`.
- A test in `src/pass` wraps what only arranges it in `timedSetup` (`test/setup-timing.ts`), never one call inside
  another, so the pull request's test report can set setup against behaviour. `test/pass-world.ts` already wraps
  its world, its open and its close, and puts the pages' files on `main` as one commit.
- No code outside a single-harness adapter file (`sessions/claude-*.ts`, `sessions/codex-*.ts`, `sessions/full-access.ts`) compares a harness: `10db/no-harness-branch` rejects `=== Provider.X` and a comparison with `'claude'` or `'codex'`. Read `HARNESS_TRAITS` or switch exhaustively (`docs/architecture/decisions/2026-12-07-a-project-chooses-the-harness-for-each-account-it-runs-on.md`); a tool or binary name that is not a harness disables the line and says why. `includes` over a harness list and a harness compared with an `AgentTool` are not caught: review checks them.
