# apps/daemon

The 10db daemon: the only database writer. It serves the UI over loopback HTTP and WebSocket,
serves agents over MCP, and runs Claude Code sessions and, for a `codex_signin` account, Codex sessions through
`codex app-server` (`sessions/codex-*.ts`).

- `src/env.ts` is the only module that parses or validates environment variables; `src/main.ts`
  hands it `process.env`. Every variable is in `.env.example` with a comment,
  except `TENDB_LIVE_EVAL_COMPOSE`, `TENDB_LIVE_OPENROUTER_KEY`, `TENDB_LIVE_RELEASE_CLAUDE` and
  `TENDB_LIVE_RELEASE_CODEX`, which are not there. Errors name variables
  and problems, never values. `main.ts` exits 4 with one line on `EnvError`, `WorktreeRootError` or `RestoreRefused`,
  and the desktop supervisor stops instead of restarting into the same refusal. A restore refusal gives
  the absolute path to the offline guide that `scripts/build.ts` copies beside `daemon.mjs`.
- Anything that launches a throwaway daemon sets `TENDB_BENCHMARKS=off`, `TENDB_CATALOGUE=off` with
  `TENDB_CATALOGUE_SNAPSHOT` naming `test/fixtures/catalogue.json`, `TENDB_JUDGE=off` and `TENDB_SLACK=off`: only the
  installed app's daemon spends the builder's keys and messages people. `scripts/dev.sh` alone leaves the catalogue
  fetch on. `tests/repo/src/benchmarks-off.test.ts` checks them; what each turns off is in `src/benchmarks/`,
  `catalogue/`, `judge/` and `slack/AGENTS.md`.
- `TENDB_PARENT_STDIN=1` makes the end of stdin mean the shell is gone: `main.ts` listens before `startDaemon`, exits 1 if it
  ends while starting (nothing is serving, and an open migration rolls back), and stops as for SIGTERM once serving.
  `TENDB_WINDOW_TOKEN_STDIN=1` makes its first line the window's token (`src/runtime-files/AGENTS.md`); `main.ts`
  attaches that reader in the tick that resumes stdin, or the line is lost.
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
- The package entry (`src/index.ts`) exports types only.
- `pnpm --filter @10db/daemon seed:factory "$PWD/.dev/window-data/10db.sqlite"` (from the checkout root, daemon
  stopped; `.dev/data` for `pnpm dev`) seeds three demo projects with goals and tasks in every Factory state
  (`scripts/seed-factory-demo.ts`). Their account is paused with no end, so nothing runs; startup recovery
  re-queues the runs seeded as running.
- Listen on `127.0.0.1` only. The share listener is a second `127.0.0.1` port behind `tailscale serve`, tailnet only;
  `src/preview-listener` is a third, which shows a project's own app and answers no API route;
  `api/auth-matrix.ts` says which credential each route takes on each listener
  (`decisions/2026-11-25-a-shared-mac-answers-on-its-tailnet-address.md`).
- A route, project field or judge decision that lets agents do more is the builder's in the table of actions
  (`api/actions/`) in the same commit; only the builder's window or a paired device, sending the builder's answerer
  header, reaches it (`decisions/2026-12-25-agents-reach-every-action-but-four-groups.md`).
- A bearer secret is never compared with `===`: the UI, dev-UI and render tokens go through `same-token/`
  (SHA-256 digests and `timingSafeEqual`), and device tokens through `devices/tokens.ts`.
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

`slow-work`, `json-or-null`, `kill-group`, `map-at-most`, `abort-race`, `mac-open`, `clock`, `log`, `sync-schedule`, `events`, `agent-skill`, `judge`, `slack`, `guard`, `permissions`, `trust`, `sandbox`, `git`, `watchpoints`, `github`, `verify`, `routing`, `picker`, `folders`, `placement`, `knowledge`, `sizing`, `test-value`, `dictation` → `plan-record` → `sessions`, `inbox`, `briefing`, `team` → `session-setup` →
`delivery`, `stakeholders`, `accounts` → `conversation` → `attachments` → `pass` → `pictures` → `mcp` → `screens` → `thread`, `shape` → `chat` → `runner` → `watcher`, `scheduler`, `recovery`, `backups`, `benchmarks`, `self-update` → `daemon` (composition root) → `main.ts`.
`api` depends only on `@10db/contracts` and its own `ApiServices` interface; the composition root
implements it and hands it to `createApp` in `ApiDeps`.

Time comes from an injected `Clock`; never call `Date.now()` or `setTimeout` directly in logic.

The fake adapter (`sessions/fake-adapter.ts`) is the test boundary for Claude Code; daemon tests never call the real CLI.

This file keeps what crosses modules.

- `accounts/`: account pauses, the monthly cap, readiness and staggered starts (`src/accounts/AGENTS.md`)
- `agent-skill/`: installs the shipped 10db-task skill and links it for Claude Code and Codex (`src/agent-skill/AGENTS.md`)
- `api/`: the HTTP routes: what `src/api/` may import, who reaches a route and the phone's app (`src/api/AGENTS.md`)
- `attachments/`: a task's attached files: streamed in, checked for secrets, kept by hash, placed read-only in each lane's copy (`src/attachments/AGENTS.md`)
- `backups/`: the copies taken before migrations and nightly, and how many are kept (`src/backups/AGENTS.md`)
- `benchmarks/`: Artificial Analysis's model list and OpenRouter's scores and speeds, each synced with the builder's own key (`src/benchmarks/AGENTS.md`)
- `catalogue/`: the model catalogue from models.dev and its four rungs (`src/catalogue/AGENTS.md`)
- `chat/`: Sessions' chats: their attended sessions, their builder tools and `@` files (`src/chat/AGENTS.md`)
- `conversation/`: what every conversation shares, and the explore engine that runs Plan's sessions (`src/conversation/AGENTS.md`)
- `daemon/`: the composition root: start-up, wiring and the services behind the API (`src/daemon/AGENTS.md`)
- `delivery/`: batches: cutting, joining, gates, landing and pull requests (`src/delivery/AGENTS.md`)
- `dictation/`: dictated text spelled with the project's words, then tidied by its account
- `environment/`: the login environment, account secrets and pinned installs (`src/environment/AGENTS.md`)
- `folders/`: gate detection, folder inspection and the routes read from code (`src/folders/AGENTS.md`)
- `git/`: the only module that runs `git`: plumbing, pins, worktrees and pushes (`src/git/AGENTS.md`)
- `github/`: the only module that runs `gh` (`src/github/AGENTS.md`)
- `goals/`: adopting a goal brief, and goal digests (`src/goals/AGENTS.md`)
- `guard/`: the PreToolUse guard: protected paths, hazards and the shell judge (`src/guard/AGENTS.md`)
- `hazards/`: a project's hazards, read from its repository, and claims per copy or project (`src/hazards/AGENTS.md`)
- `json-or-null/`: the JSON a text holds, or null
- `judge/`: routine decisions asked of a fast model through OpenRouter, and each decision model's cost and time (`src/judge/AGENTS.md`)
- `keep-awake/`: keeps the Mac awake while lanes run (`src/keep-awake/AGENTS.md`)
- `kill-group/`: kills a child's process group
- `knowledge/`: the knowledge rules: scope, the context pack and promotion (`src/knowledge/AGENTS.md`)
- `load/`: the load guard that holds work while the Mac is overloaded (`src/load/AGENTS.md`)
- `mac-open/`: opens a path or a page with `/usr/bin/open`
- `map-at-most/`: an async map with a limit on runs at once
- `mcp/`: 10db's MCP tools for sessions: commits, claims, report_pages (`src/mcp/AGENTS.md`)
- `merged-work/`: tasks a pull request 10db did not open has done: marked done, or held from starting (`src/merged-work/AGENTS.md`)
- `outbound/`: the one `fetch` for outbound calls (`src/outbound/AGENTS.md`)
- `pass/`: a Workbench pass: turns, sign-off, close and the work kept in Your folder (`src/pass/AGENTS.md`)
- `permissions/`: a lane's permission rules (`src/permissions/AGENTS.md`)
- `picker/`: which planned task runs next (pure) (`src/picker/AGENTS.md`)
- `pictures/`: pictures of the builder's app: the pinned browser, preview marks and pruning (`src/pictures/AGENTS.md`)
- `placement/`: where a new task works (pure) (`src/placement/AGENTS.md`)
- `plan-record/`: a Plan's whole record and how it reaches the lanes (`src/plan-record/AGENTS.md`)
- `preview/`: runs a project's preview command while a pass is open (`src/preview/AGENTS.md`)
- `priority/`: CPU priority for lane and gate processes (`src/priority/AGENTS.md`)
- `review-door/`: the review door, a process of its own under the gate's sandbox, and the daemon's host for it (`src/review-door/AGENTS.md`)
- `review-links/`: this Mac's connection to its review router (Connect This Mac, Test and Disconnect), its review links and their mailbox, and how the four review modules make one road (`src/review-links/AGENTS.md`)
- `review-preview/`: a review link's commit, and the project's app it shares, held, proved and brought back (`src/review-preview/AGENTS.md`)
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
- `slack/`: the only module that calls Slack, and the pictures 10db posts there (`src/slack/AGENTS.md`)
- `stakeholders/`: questions for people outside 10db: triage of a question card, drafts, sends and replies (`src/stakeholders/AGENTS.md`)
- `team/`: the team configuration and each task's step plan (`src/team/AGENTS.md`)
- `trust/`: each session's trust policy, and 10db's judge: the fast path, `crosses_limit` and the grants (`src/trust/AGENTS.md`)
- `verify/`: the gate runner and machine-wide gate slots (`src/verify/AGENTS.md`)
- `watchdog/`: kills a daemon whose main thread has stopped (`src/watchdog/AGENTS.md`)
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
  root is resolved by path and trusted, so every part a lane can write goes in the relative path. The MCP
  config and hooks the daemon reviews from a project's registered path (`project.repoPath`: Settings › Trust
  and the MCP config and hook cards) use `readRegisteredConfigFileIn`, which refuses a root that now leads
  somewhere else: another checkout's lanes may write the folders above it. Other reads from that path
  (registry hosts, Radar's manifests) and a session's read of its own checkout still resolve the root and
  trust it.
  `tests/repo/src/checkout-reads.test.ts` lists every module that opens a file by path, and why.
- A test that needs what no sandbox gives (a setuid `ps`, a short path under the shared `/tmp`, the builder's real home, Seatbelt itself) skips with `SANDBOXED` from `test/fixtures.ts` (`TENDB_SANDBOX=1`) and says why; CI and an unsandboxed `make gate` still run it. A test that starts a daemon process passes it the test's own `TMPDIR` and `GIT_CONFIG_GLOBAL=/dev/null`. The native CI job sets `TENDB_REVIEW_BROWSER` to the runner's Chrome executable, so `test/review-links.test.ts` opens Create's exact URL in a real browser; the usual Vitest jobs need no browser.
- `createTempRepo` copies a template repository that `test/repo-template.global.ts` builds once per test run with `buildRepoTemplate` and removes after it: a copy is a few file writes, where building a repository takes nine git calls. A change to what every test repository holds (its config, its first commit) goes in `buildRepoTemplate`.
- A session runs in its launch env (the project env plus its account's variables); the gate and the shipping gate get the lanes' allowlist of the project env (the login env with every billing switch stripped), inside their sandbox, and the repo's stdio MCP servers get `PATH`, `HOME` and their approved variables from it, plus the lanes' allowlist inside their sandbox. Nothing from the daemon's own `process.env` reaches a project's commands.

## Tests

- Use `createSkillFixture` for bundled CLI tests that start an ordinary daemon. It gives each
  fixture a private HOME and a migrated database. Keep first-run tests on an absent data directory.
  Polls may use `runCommand` with the built version and the skill's own token. Keep a bundled read of
  each command and its flags, along with refusals, discovery and checks after shutdown.
- `testDir` lasts through a single test's teardown. Use `tempDir` with explicit cleanup for a suite
  or a harness whose lifetime can span tests.

- A delivery test starts from a named world in `test/delivery-worlds.ts`: `opened`, `committed` and `shipped`,
  each built through the real pipeline on a `createDeliveryHarness` from the world before it, and each checking it
  got there. The module also holds the helpers those tests share (`commitIn`, `pathOf`, `branchOf`, `checkoutOf`,
  `onOrigin`). A test that needs a state none of them gives adds a world there, not a builder in its own file;
  setup only one file needs, such as a file planted before the ship, starts from a world and passes it on as `from`.
- No code outside a single-harness adapter file (`sessions/claude-*.ts`, `sessions/codex-*.ts`, `sessions/full-access.ts`) compares a harness: `10db/no-harness-branch` rejects `=== Provider.X` and a comparison with `'claude'` or `'codex'`. Read `HARNESS_TRAITS` or switch exhaustively (`docs/architecture/decisions/2026-12-07-a-project-chooses-the-harness-for-each-account-it-runs-on.md`); a tool or binary name that is not a harness disables the line and says why. `includes` over a harness list and a harness compared with an `AgentTool` are not caught: review checks them.
