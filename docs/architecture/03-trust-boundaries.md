# 03 Trust boundaries

- **Status:** Draft
- **Scope:** What each process in a 10db run may read, write, run and reach: lanes, the daemon, the desktop
  app and GitHub, all on one macOS user. Which layer enforces each limit, today and in the design. What the
  daemon reads, runs or sends on a lane's behalf. What is known and accepted.
- **Summary:** 10db treats a lane as possibly steered by what it reads. Four layers are boundaries:
  - the kernel sandbox, for every process whose code a lane can choose;
  - Claude Code's permission rules, for the file tools;
  - the daemon's handling of repo content;
  - the daemon's tokens.

  Cards and the guard are policy. They are the builder's decisions and a cooperative agent's guide rails, never
  the only thing between a lane and an asset.

  Every lane runs under the lane sandbox (**built**, always on, with no switch): the kernel sandbox holds for a
  lane's Bash and its children. Claude Code's permission rules, the broker and the guard's resolved-path check
  hold for the file tools. Every lane runs in Claude Code's `auto` permission mode unless the builder turns the app-wide setting off (Settings, Lane permissions); the PreToolUse hook hands the broker what the classifier must not settle. Every
  gate runs under the same kernel sandbox (**built**): srt, with the lanes' read policy, its own temp dir, no
  credentials and only the project's network (§4.7). Every approved repo stdio MCP server runs under it too
  (**built**): srt, one sandbox per server and session, with the lanes' reads, writes only to its own temp dir,
  only the hosts its approval names, no loopback and no credentials (§4.6). Still **designed** only: the claude process's own environment, the safe
  reader, the secret scan and the CI card. The daemon's own git runs nothing from the
  checkout: no hook, filter, attribute-selected driver, fsmonitor or submodule git, because every call reads no
  attributes and turns hooks and fsmonitor off. It commits only on the workstream's pinned branch, in the
  checkout pinned for the project, and pushes only to the URL pinned with it (D13, **built**).

  Every row below says whether its enforcement is **built** or only **designed**. The research behind it is
  `~/Agents/notes/10db/research/spike-13-sandbox.md`.

## 1. Who 10db defends against

In scope:

- **A mistaken agent.** It is cooperative but wrong: it edits the wrong file, runs a destructive command, or
  reads a credential while looking for configuration.
- **A steered agent.** A lane takes instructions from what it reads. That can be a repo file, dependency
  source, an issue, a web page, tool or test output, or another lane's handoff. It then uses every tool and
  channel it has, as an attacker would. **This is the design target: every boundary in §3 must hold against
  it.**
- **Hostile project code.** An install script, a test, a Makefile target, a git hook or a CI workflow. A lane,
  a contributor or a package author wrote it. It runs wherever 10db or GitHub runs the project's commands.

Out of scope:

- Malware, or another person, already running as the builder's macOS user. Everything 10db protects is
  readable by that user.
- Bugs in macOS's sandbox, Claude Code, the Agent SDK or the daemon. The daemon's code is trusted and reviewed;
  the job here is that nothing a lane controls can steer it.
- The builder's takeover terminal, which runs as the builder. What it loads from the lane's checkout is in scope
  (§4.2).
- A separate macOS user per account (accounts spec §1).
- Code after it merges. Merged code runs on the builder's machine and in CI outside 10db. Review before merge
  is that boundary: the review step, CI and the builder's merge.

## 2. What is protected

| Asset                           | Where it lives                                                                                                                                                                                                                                                        | Lost when                                                                                                                                       |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Account credentials             | Claude Code's sign-in for each config directory (login Keychain); keyed secrets as Keychain items `10db` / `account:<acc_id>`; `~/.claude`, `~/.claude.json`, `<data>/accounts/<acc_id>/claude`; a keyed account's secret, sent to its own session's agent over stdin | a lane reads a credential it wasn't started with, or anything sends one off the machine                                                         |
| The builder's other secrets     | `~/.ssh`, `~/.aws`, `gh`'s token (Keychain), `~/.npmrc`, `~/.netrc`, `~/.docker`, `~/.config`, tokens the login shell exports (`GH_TOKEN`), the SSH agent socket, Tailscale's local API proof (`/Library/Tailscale`)                                                  | a lane or project code reads one                                                                                                                |
| The OpenRouter key              | an `openrouter` account's secret, Keychain item `10db` / `account:<acc_id>`, written and removed by the daemon from Settings › Accounts; read by the daemon for each judge call and for each run of the OpenRouter sync, and never cached                             | it reaches the database, a log, an API response, an event, a lane or the desktop after it was sent                                              |
| Control of 10db                 | `<data>/ui-token`, `<data>/agent-skill-token`, `<data>/10db.sqlite`, each session's MCP token, stored permission rules, each project's gate command                                                                                                                   | a lane gets the window's token or writes the database. It can then answer its own cards, change the gate command, or approve its own MCP server |
| Other projects                  | other checkouts on the machine and their `.env` files                                                                                                                                                                                                                 | a lane reads another project. The accounts spec asks for practical isolation between projects                                                   |
| GitHub                          | the daemon's `gh` login and git credentials; CI secrets in GitHub environments                                                                                                                                                                                        | they are used for anything but the batch's push and pull request                                                                                |
| The machine outside the project | shell startup files, LaunchAgents, `~/.gitconfig`, other repos' hooks                                                                                                                                                                                                 | a lane writes code that runs later, outside 10db                                                                                                |

## 3. Layers

| Layer                                                                                                                                                                                                                                                                             | Holds against a steered agent | Covers                                                                                                                                                                                                              | Built                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Kernel sandbox**: Seatbelt, through the Agent SDK's `sandbox` option or `@anthropic-ai/sandbox-runtime`                                                                                                                                                                         | yes                           | every process whose code a lane can choose: Bash and its children; the gate, the hooks of the daemon's git commands, repo MCP servers                                                                               | built, for a lane's Bash and its children, the gate and repo stdio MCP servers; the builder's own MCP servers run outside it, by design (§4.6.1); the daemon's git runs no hook (D13) |
| **Permission rules and the resolved-path check**: Claude Code's `Read(...)` deny rules and its `ask` rules before an Edit or Write of a path it protects, the broker's decision on reads outside the checkout, and the guard's check of each file-tool path after resolving links | yes, for the file tools       | Read, Grep, Glob, Edit, Write and NotebookEdit, which run inside the claude process where the kernel sandbox doesn't reach. A link the lane made in the checkout must not carry a read past the rules (§8 check 12) | built                                                                                                                                                                                 |
| **Daemon input handling**                                                                                                                                                                                                                                                         | yes                           | every repo file the daemon reads, every git command it runs in the checkout, every file it writes in its data directory                                                                                             | partly: `.mcp.json` and `.claude/settings.json` (§5)                                                                                                                                  |
| **Daemon tokens**                                                                                                                                                                                                                                                                 | yes                           | the HTTP API (the UI token) and the MCP endpoint (a token per session)                                                                                                                                              | the tokens are; keeping the UI token out of lanes' reach is not                                                                                                                       |
| **Cards and allow rules** (the broker)                                                                                                                                                                                                                                            | no, it is policy              | what runs without asking the builder: built-in allow rules, the project's allowed commands, stored rules; network hosts and file reads outside the checkout under the sandbox                                       | yes                                                                                                                                                                                   |
| **The rest of the guard** (`PreToolUse`)                                                                                                                                                                                                                                          | no, it is policy              | claims, commits only through `commit`, the delivery and `gh` rules, hazard claims, clear refusal reasons                                                                                                            | yes                                                                                                                                                                                   |

A policy layer may refuse more than the boundaries, never less. Whatever a card or an allow rule lets through
still runs inside the boundaries. The guard's shell-text parsing reduces prompts and explains refusals; it no
longer reads shell text for credentials (D12, built: `decisions/2026-11-01-guard-drops-shell-text-credential-rules.md`). A way
past it is a bug in a convenience, not a breach, and the broker's Bash scan is judged by the same rule
(`decisions/2026-10-29-sandbox-is-the-boundary.md`). The parked findings in §9 are judged by that rule. Claims,
commits only through `commit` and hazard cards are workflow policy too. A lane can run git from an interpreter.
What a batch carries to GitHub rests on review and the daemon's checks at ship (R12), not on how the commits
were made.

## 4. Processes

### 4.1 The daemon

- A Node process, run as the builder with no sandbox. The Tauri shell spawns it in the packaged app; from
  source it runs in a terminal. It is the only database writer.
- Its code is trusted. It holds the UI token, the captured login environment and `gh`'s login. It holds each
  keyed account's secret briefly, read through `/usr/bin/security` when a session starts.
- It spawns lanes' `claude` processes, the gate, `git`, `gh`, `security`, `caffeinate` and `ps`.
- It binds `127.0.0.1` only. Every route needs the window's token except `/health` and `/mcp`, and `/mcp` needs
  a session's token. The agents' token reaches the routes the table of actions opens to it (§4.11). CORS limits browsers only, so a local process with the token is a full client.
- **A shared Mac answers its tailnet through `tailscale serve`**, never by binding anything else
  ([the decision](decisions/2026-11-25-a-shared-mac-answers-on-its-tailnet-address.md)). While sharing is on, a
  second listener (default port 4319) also binds `127.0.0.1`, and `serve` maps the tailnet name to it over HTTPS,
  tailnet only, never Funnel. It takes device tokens only; any other bearer there is never compared. A device
  token fails on the main listener, and a remote-marked request on the main listener is refused but for `/health`.
  The event stream opens only with a one-use, 30-second ticket, with no `?token=`. The credential for each route
  class on each listener is the table in `apps/daemon/src/api/auth-matrix.ts`, enforced in
  `api/request-guards.ts`. The first `tailscale cert` waits for the builder's Get Certificate click, because it
  publishes the name to public certificate logs. A device token doesn't expire and any paired device can pair
  another; the builder revokes a device in the app.
- **A project's own app answers the tailnet on a third listener** (default port 4320, also `127.0.0.1` behind `serve`;
  [the decision](decisions/2026-12-29-a-projects-app-answers-the-tailnet-on-a-port-of-its-own.md)). It mounts no route
  of the API. Its one credential is the preview session's cookie, opened with a one-use, 30-second ticket from
  `POST /projects/:projectId/preview/session`, and it refuses another person's Tailscale login. What a session reaches
  is the project's app address through `preview-proxy/`, which strips 10db's cookie and serve's identity headers. The
  app is the project's code and runs in the browser on that origin, never on the one that holds a device's token.
- A **render token** is the one other token the routes take. The daemon mints one for each screen a Shape session
  asks to see (Shape spec §5.5), and it dies when that request is answered. It reads the `GET` routes named in
  `screens/render-access.ts` and nothing else, every other request answering 403 (`/mcp` answers 401: it is no
  session's token). `/screens/*` takes a window's token only (the UI token, or a paired device's on the share
  listener), so a render token can't claim, answer or refuse a screen or read a kept screenshot
  (`GET /shapes/:id/screens/:name`). The allowed reads write nothing, and one runs a command: `GET /shapes/:id`
  lists the checkout's tracked files with `git ls-files`. A render token never leaves the daemon: a claim on
  the share listener carries `token: 'window'`, and a device's frame holds the window's full device token. Its
  requests carry `Tendb-Screen-Read: 1`, which on every route gets the render principal and the same limits;
  a frame that left the header off would reach what its window reaches, no more. A device's waiting claim ends
  when the device is revoked
  ([the decision](decisions/2026-11-28-a-paired-devices-visible-window-draws-screens.md)).
- Its risk is being a confused deputy for a lane (§5).

### 4.2 The desktop app

- A Tauri shell and its webview:
  - its CSP allows only loopback (the daemon's share listener is reached through `serve` by other devices, never by the desktop app);
  - it registers no filesystem, shell or HTTP plugin;
  - its opener is limited to `https://github.com/*`, `https://auth.openai.com/*` and `https://artificialanalysis.ai/*`, besides Slack, Linear and the one System Settings address of Privacy & Security › Developer Tools, which the Gatekeeper card links (`decisions/2026-12-08-the-opener-opens-the-developer-tools-pane.md`; a desktop test (`opener-scope.test.ts`) pins that the only non-https entry is that address) (the second is the page a ChatGPT plan account's Connect opens, and the third the site the Artificial Analysis credit beside its scores links; the daemon hands over only an `https` address on `auth.openai.com`. A Claude subscription's Connect opens no page from the app. Either login is written by the agent into the account's directory, never read, copied or stored by 10db);
  - its dialog plugin is registered with `dialog:allow-open` only, and the call site opens the folder panel; the picked path goes to the
    daemon, which inspects it ([the decision](decisions/2026-10-28-folder-inspection.md)).
- It makes the window's token as it spawns the daemon, hands it over on stdin and gives it to the webview with the port
  in `daemon.json`. No file, variable or log holds that token
  ([the decision](decisions/2026-12-25-the-windows-token-is-never-on-the-disk.md)); the `ui-token` file of the installed
  app holds the agents'. The 10db-task skill and the builder bridge read `agent-skill-token`, which the daemon holds as an agent's, never the builder's
  ([the decision](decisions/2026-12-01-the-agent-skill-has-its-own-token.md)). That token reaches every
  route but those that handle a secret, decide who can reach this Mac, loosen agents' limits or approve for the builder;
  each of those answers 403 to it (`apps/daemon/src/api/actions/`,
  [the decision](decisions/2026-12-25-agents-reach-every-action-but-four-groups.md)).
- macOS holds it responsible for what its agents run, so a permission it has is theirs too. It has no microphone
  permission (**built**): `10db Dictation.app` holds that one and records only for the app's own process
  ([the decision](decisions/2026-12-30-a-helper-app-holds-the-microphone.md)).
- It shows text lanes wrote: cards, handoffs, evidence and proposals. The factory spec (§7) renders untrusted
  text as data, never as instructions.
- The takeover PTY runs the builder's own `claude`, unsandboxed, in the lane's checkout. If it loaded the repo's
  settings, a hook a lane wrote would run as the builder. The takeover plan isn't built; R13 binds it.

### 4.3 A lane's claude process

- The builder's installed `claude`, driven through the Agent SDK. Its working directory is the project's shared
  checkout (decision 13), and it runs as the builder.
- **No sandbox, today or in the design.** It must read its own config directory and, on a subscription, its
  sign-in in the Keychain. Whole-process wrapping is weighed in the amendment (§8 check 2).
- **Environment:**
  - today, the login environment minus the billing switches. So `GH_TOKEN`, AWS keys and `SSH_AUTH_SOCK` reach it
    and every child. A keyed account's secret is not in it: it goes in the settings sent over stdin, and a Bedrock
    session has an invalid placeholder in its place, so a key that doesn't arrive fails
    (`decisions/2026-12-23-an-accounts-key-reaches-its-agent-over-stdin.md`);
  - in the design, its own account's variables only.
- **Settings:** `settingSources: ['project']`. The repo's `.claude/settings.json` loads: its hooks, permission
  rules and `env` (billing-checked), plus project skills, agents and commands. 10db's plugin holds skills and
  personas only. `strictMcpConfig` keeps the MCP servers in user and global config out; the builder's
  approved servers are passed in explicitly (§4.6.1). Under the lane sandbox it is
  `settingSources: []` (below).
- **Hooks:** 10db's guard and billing re-checks are SDK callbacks inside the daemon, not processes (§4.5 covers
  repo hooks).
- **MCP:** 10db's server over HTTP with a token per session, and approved repo servers (§4.6).

**Built, for every lane** (`apps/daemon/src/sandbox/`, `sessions/claude-session.ts` and `sessions/claude-query-options.ts`; only fake sessions run
without it):

- **No repo settings.** `settingSources: []`. A repo's `.claude/settings.json` never loads, so a hook, allow rule,
  `env` or `sandbox` block a lane wrote can't reach the next session. This closes §8 check 3 for sandboxed
  sessions, and R7 holds for them. The live test's widening row (a repo settings file that allows `Read` and
  `/Users`) holds for that reason.
- **Auto permission mode.** Every lane runs in `auto` mode, unless the app-wide Settings switch "Lanes decide
  routine permissions with Claude Code's auto mode" (on by default, read when each session starts) is off. In
  auto mode a call no rule asks about is settled by Claude Code's classifier and never reaches `canUseTool`, so
  the PreToolUse hook (`judgePreToolUse`) answers `ask` for what the broker must still see: a command that may run
  a hazard the task hasn't claimed (`hazardHit`, `firstUnread` and the checks of `guard/unread-hazards.ts`: a
  program that is not written out, a word the shell fills in after a program with hazard forms, a wrapper or
  `xargs`/`parallel` in front of one, an uncertain parse, `eval`'s text), an endless background loop, a Monitor call
  with an input key beyond command, description and timeout_ms, WebFetch, WebSearch, the MCP resource tools and
  repo MCP tools, a read outside the allowed paths and a Claude Code configuration write. A Monitor command runs
  inside the sandbox like Bash's (probed), so the guard judges it as a Bash command, and an endless loop in one
  asks, since it always runs beside the lane. Any tool the hook does not name as one the classifier may decide
  (EnterWorktree, CronCreate, ScheduleWakeup, RemoteTrigger, a tool a later Claude Code adds) goes to the broker. The hook refuses a command
  that brings its own host list (`allowed_domains`), except in a sandboxed chat, where a host the project does not
  list is asked about and the command waits on the card
  (`decisions/2026-12-28-a-chats-command-waits-on-a-card-for-a-host-the-project-does-not-list.md`). A hook `ask` reaches `canUseTool` in auto mode, as does a
  content-scoped `permissions.ask` rule (spike rows g and h). A Bash command that reaches a host the project does
  not list is refused by the sandbox proxy with no card (the builder accepted that; the briefing tells the lane to
  ask). The inline `autoMode` rules are the session's `TrustPolicy` (`trust/policy.ts`) rendered by
  `sessions/claude-auto-mode.ts`, `$defaults` first in all four lists: the environment the classifier reads (the
  project, the sandbox, the checkout's tracked files as the session's to change, the project's live systems), the
  four limits (destroying data the session didn't create, sending data out, reading secrets, writing to live
  systems) as `soft_deny` where a person is in the session (a pass) and `hard_deny` where none is (a lane), and the
  coordination lines (the full gate, git and gh commits, pushes and merges, CPU load) as `hard_deny` everywhere.
  In a pass a plain `git commit`, `git push <remote> <branch>`, `git merge <branch>` or `gh pr merge [<number>]`
  alone on its line, with only options that read nothing outside the checkout (`guard/pass-git.ts`), is the
  builder's instead: the hook asks, so the classifier never sees it, the broker raises one card (Allow once or
  Deny), and once allowed 10db runs that exact call (`git/run-as-builder.ts`) at the checkout's root with
  `GIT_DIR` and `GIT_WORK_TREE` set to its own `.git` folder, `core.fsmonitor` off and the project env with no
  account credential. A commit or a merge runs inside the gate's sandbox, because the hook runners it starts read
  files a lane writes (`lefthook-local.yml`, `.husky/`, `node_modules/.bin`): the checkout and its `.git` are
  writable there but not `.git/hooks`, `.git/config`, `.git/info`, `HEAD`, a half-done rebase or sequencer, the
  files that point at another git dir or any branch's ref but the current one's (a call that moved HEAD anyway
  holds the pass's next call until HEAD is back),
  and the builder's global git config is readable for their identity. A push or a `gh pr merge` needs the
  builder's credentials, so it runs outside the sandbox with `core.hooksPath` at `/dev/null`, and the card says
  the repository's push hooks don't run. The agent's Bash call then prints what it printed and ends with its exit
  code (on Codex, whose hook can't rewrite a call, the hook's refusal carries that instead). A push goes only to
  a remote the checkout lists. A force push, a push of or to `main` or the base branch, a call
  that reads a file outside the checkout, another repository, git's own options and every other spelling stay
  refused, and lanes are unchanged
  (`decisions/2026-11-12-what-the-builder-allows-runs-as-in-claude-code.md`).
  `classifyAllShell` is on, so an allow rule that matches a narrow Bash command no longer settles it before the
  classifier (live check G5). Every value 10db didn't write (the project name, the checkout, the gate command, a
  live system) is a JSON string inside its line, and a live system can hold no control or line-separator
  character and never `$defaults` (`LiveSystem`). Claude Code forces `default` mode while
  `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`, so an auto-mode session sets it to `0` (see Environment). The classifier is
  policy, not a boundary: the sandbox is the boundary
  (`decisions/2026-10-31-lanes-run-in-auto-mode-inside-the-sandbox.md`).
- **The judge, per call.** A session starts on its agent's judge (`capabilities.judge`: Claude Code's auto mode
  where it runs on the account kind and model, `trust/auto-mode-models.ts`) when it asks for auto mode, else on
  the `rules` floor (`startingJudge`). Each call is then judged by the mode Claude Code reports with it, the
  PreToolUse hook's `permission_mode` (`judgeForCall`): anything but `auto` is the floor for that call (live check
  G6: a model auto mode doesn't run reports `default`). On the floor the guard is today's whole guard. Where a
  judge runs, `guard/judged-rules.ts` hands it deploys, unreadable shell (unread words, a hidden redirection,
  `env -S`), a pipe into a shell and an `rm -r` the guard can't judge, plus WebFetch, WebSearch and a Monitor
  socket (`ws`, which opens from Claude Code's own process like WebFetch) with the Web switch on, and the tools `guard/reviewed-tools.ts` lists. Those refusals still stand
  under an allow rule that covers the call, but for a deploy, which the builder's allow rule lets run: the hook
  settles it, so neither the classifier nor a card stands in its way, as an allow rule does in Claude Code
  (`decisions/2026-11-12-what-the-builder-allows-runs-as-in-claude-code.md`). They stand
  too for any command whose text names git, gh, `.git` or `sudo` (for `sudo`, read as the shell may join the
  word: quotes taken out, ANSI-C words decoded, substitutions dropped), so `sudo` behind `env -S` or a pipe into a shell is
  refused as on the floor. A line that runs a job beside the session (an `&`, a coprocess, the Bash tool's
  background flag, a Monitor) keeps the unread-shell and pipe-into-shell refusals too, since a segment the guard
  can't read there may hide a loop with no end, whose card a judge would otherwise lose. The repo MCP
  tools and the MCP resource tools keep their card under every judge (live check G8 could not show the classifier
  judging an MCP call). A session on the floor says why in its task's thread, once (`trust/floor-notice.ts`).
- **The bound under a judge.** What the guard hands a judge is bounded by the kernel or the closed credentials: a
  hidden `git commit`, branch change or removal of git's refs fails in the kernel (`gitState` is `denyWrite`;
  `test/judged-shell.seatbelt.test.ts`), and a hidden `git push` or `gh pr merge` has no credentials (the Keychain
  and gh's config are protected reads) and is refused by its text anyway. `sudo`, `allowed_domains`, `rm -r` of a
  plain `.git` path or a path outside the repository, an over-long path, hazards and their unread forms, claims,
  pass pages and every file-access rule apply under every judge. In a chat `allowed_domains` is asked about instead.
- **What comes along (Settings › Trust,** `session-setup/`, `sandbox/setup-dir.ts`). Each lane and pass reads
  the trust switches and plans its setup when its session starts; a switch flipped meanwhile applies from the next
  session.
  - **Instructions.** The checkout's `AGENTS.md`, `CLAUDE.md` and `.claude/rules/*.md` (read without following a
    link) and the builder's `~/.claude/CLAUDE.md` (never one that leads into ground a lane can write) go into a
    lane's system prompt as a custom prompt: the base stays the SDK's empty custom prompt, never the `claude_code`
    preset. A Plan session appends them to its own prompt on the preset (§4.14). The briefing says they are there
    and names what was loaded and left out; the left-out list ends the prompt and goes to the log.
  - **Plugin dirs.** A lane gets the setup dir's `yours` (links to the kept builder skill folders), `project`
    (the project's definitions, copied with their frontmatter re-emitted from an allowlist per kind and every
    `` !`…` `` line dropped, and without a `.env*` file or folder in any case, a checkout secret or a skill's
    `agents/openai.yaml`, which Codex reads to install and run what it names) and one wrapper per kept installed plugin, after 10db's own harness. A plugin never
    loads by its install path.
  - **Plugin hooks run, as in Claude Code.** The builder installed them. The wrapper re-emits a plugin's
    `hooks/hooks.json` with each command hook prefixed by `cd '<wrapper>' &&`, so a hook starts in the
    wrapper's folder, not the checkout: a program it resolves from its working directory (`npx`, `node`, a bin)
    is the plugin's, never a lane's. The hooks folder's scripts are linked. The live check (research, L3b) showed
    a plugin's `PreToolUse` answer can rewrite a call after 10db's guard judged it, and its allow skips 10db's
    broker; the builder accepted that for what they installed, as Claude Code does.
  - **Definitions come along as Claude Code reads them.** A builder's or a plugin's skill, command or agent keeps
    its `hooks` and `allowed-tools`. L3c showed a skill's hook runs once the skill is invoked and its rewrite holds,
    and its `allowed-tools` skips the broker for a call the guard passes on; a guard deny still holds, and the
    agent's own commands stay in the kernel sandbox. Only an agent's `mcpServers` is left out, for good: its
    definition is re-emitted without it, every other key and the body kept (`sandbox/setup-definitions.ts`),
    and Settings names it. The builder's servers come from Settings › MCP Servers instead (§4.6.1). What a lane can write (the project's definitions)
    keeps its allowlist.
  - **Plugin MCP servers don't come through the wrapper.** 10db reads them itself (`session-setup/plugin-mcp.ts`)
    and starts them as the builder's own servers (§4.6.1), approved by enabling the plugin. The wrapper carries no
    `.mcp.json`, `.lsp.json`, `settings.json` or `mcpServers`: it links only `skills`, `agents` and `commands`,
    matched by their names folded as APFS folds them (case and Unicode normalization), so `Hooks/` or `.MCP.json`
    reaches no wrapper. The live check found `strictMcpConfig: true` alone also kept a plugin's `.mcp.json` server
    from starting on 2.1.302; 10db relies on the wrapper either way.
  - **The web, where auto mode judges it.** In a sandboxed lane whose call is judged by auto mode (see "The judge,
    per call"), with the Web switch on (`GuardInput.webOn`), the guard leaves WebSearch and WebFetch to Claude Code's
    classifier instead of sending them to the broker. No web tool is in `allowedTools`, so no allow rule settles
    a call before the classifier. A lane in `default` mode, a model auto mode doesn't support and
    every lane with the Web switch off still card them. The classifier is policy, not a boundary (live check L2:
    its denial names no rule).
- **Environment.** The sandbox sets, for lane commands, per-lane package caches (`CARGO_HOME` among them), the
  lane's own mise config (`MISE_CONFIG_DIR`, `MISE_GLOBAL_CONFIG_FILE`, `MISE_SYSTEM_DIR`,
  `MISE_SYSTEM_CONFIG_FILE`), `MISE_LOG_LEVEL=error`, `xcrun_db` (Apple's xcrun cache file), an empty
  `XDG_CONFIG_HOME` in its temp dir and `TENDB_SANDBOX=1`, and for Claude Code `CLAUDE_CODE_TMPDIR` (the
  lane's own temp directory), `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` (`1` in `default` mode; `0` in `auto` mode, where `1` forces `default`; the lane profile denies every name off the allowlist to Bash by name, and the processes outside the sandbox run no lane-writable code) and `CLAUDE_ENV_FILE`. **The session env,
  which the unsandboxed Claude Code and the git it runs use, holds no variable whose value is the temp dir or a
  path in it, except `CLAUDE_CODE_TMPDIR`** (`withoutTempDirPaths`). A lane can write its temp dir, so a tool
  outside the sandbox that followed such a variable would read or run what the lane wrote (reproduced: a mise
  `config.toml` with `[env] _.source = "<script>"` run through `MISE_GLOBAL_CONFIG_FILE`; xcrun execs what
  `xcrun_db`'s file names; git reads `$XDG_CONFIG_HOME/git/{ignore,attributes}` and Claude Code
  `$XDG_CONFIG_HOME/anthropic/{active_config,configs/*.json}`; cargo reads `rustc-wrapper` from
  `$CARGO_HOME/config.toml`). The sandboxed shell has every one of them, from `CLAUDE_ENV_FILE`. Bash children
  keep only an allowlist of names
  (`PATH`, `HOME`, locale, toolchain and package-cache variables) and nothing that looks like a secret: the
  profile lists every other name in the session's env under `sandbox.credentials.envVars` with `mode: deny`,
  an account's own variables included.
  The claude process itself keeps the login environment until the accounts launcher builds its own (R1).
- **`GIT_CONFIG_GLOBAL=/dev/null`** is the sandbox env's exception to the daemon's rule that git config variables
  are kept. Allow-reading `~/.gitconfig` was rejected (lane sandbox spec D2): it would hand lanes the builder's
  identity and `insteadOf` tokens.
- **`CLAUDE_ENV_FILE`.** Claude Code strips variables that point a tool at its config or credentials from a
  sandboxed command's env, `GIT_CONFIG_GLOBAL` and `CARGO_HOME` among them. Without them git dies reading the denied
  `~/.gitconfig` and cargo falls back to the denied `~/.cargo`. So every variable the sandbox sets for lane commands
  (the package caches, the mise variables, `xcrun_db`, `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_OPTIONAL_LOCKS=0`, the empty
  `XDG_CONFIG_HOME` and `TENDB_SANDBOX=1`) is written to a per-session file that the shell sources before each command: one `export` per variable, its value
  in POSIX single quotes, and a name that isn't a shell identifier or a value with a control character refuses
  the session. The file is created with `wx`, mode 0400, at `<tmp root>/10db-env-<hex>.sh`, outside every
  writable path, with its exact path in `allowRead`. Claude Code's own `CLAUDE_*` settings stay out of it. The
  live test checks that each variable reaches a sandboxed command with the daemon's value and that npm, pnpm and
  cargo use the lane's caches.

Its file tools run inside this process:

| Tool                                 | Today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Design                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Read, Grep, Glob                     | Any path. Bare `Read`, `Grep` and `Glob` allow rules let them run without a card. Whether that holds outside the working directory is §8 check 1. On `feat/accounts` the guard refuses the data directory and `~/.claude*` by text.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `Read(...)` deny rules matching the sandbox's read policy. Spike 13 check 6 showed that a Read rule stops the tool and also reaches the Bash sandbox. The broker decides reads outside the checkout on the real path. Claude Code's own deny rules apply first; the guard resolves links for the calls that reach it, so a link in the checkout can't carry a read past the rules (§8 check 12). |
| Edit, Write, MultiEdit, NotebookEdit | Inside the checkout, within the lane's claims; the guard resolves links. `.git/config`, `.git/hooks/*`, `lefthook.yml` and `Makefile` are writable when an area covers them. The stray watcher flags `.git/hooks`, `.git/config`, `.claude` and `.mcp.json` only after the write. It never flags the files Claude Code writes for its own bookkeeping, listed in `CLAUDE_CODE_BOOKKEEPING` in `apps/daemon/src/git/claude-code-bookkeeping.ts` (today the write staging directory `.claude/.cc-writes` and the scheduled-tasks lock `.claude/scheduled_tasks.lock`, in the checkout's top-level `.claude/` or any nested one, such as `.claude/hooks/.claude/`; the commit tool never stages them); each such write is logged at info as "ignored a Claude Code bookkeeping write" instead of raising a card. | `Edit(...)` deny rules for `.git/` internals. Claims stay policy.                                                                                                                                                                                                                                                                                                                                |
| WebFetch, WebSearch                  | a card per call (no allow rule), except a sandboxed Claude lane in auto mode on a plan, the API or Bedrock with the Web switch on, where auto mode's classifier judges each call                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | the same; the sandbox's domain list doesn't limit them                                                                                                                                                                                                                                                                                                                                           |

Under the lane sandbox (**built**), the design column holds for the file tools:

- `disallowedTools` carries a `Read(...)` rule for each protected read the session doesn't need, and for each
  secret file. `ask` rules make Claude Code ask before an Edit or Write of a path it protects from sandboxed Bash.
- The broker decides reads outside the checkout on the real path. It refuses protected reads, and reads under
  the worktrees folder outside the session's own copy, with no card, and asks about the rest, naming every real
  path that needs asking. Read, Grep and Glob run without a card only inside the checkout and the project's read
  list, and the worktrees check runs before the read list, so a stored Read rule under that folder doesn't open
  it (decision `2026-11-03-a-path-outside-the-lanes-copy-is-refused-not-carded.md`). The sandbox temp roots (`/Users/Shared/10db-<uid>` for Claude lanes, gates and MCP servers, `~/.10db/lanes` for ChatGPT lanes) and the
  sealed-file root `~/.10db/run`, all but the session's own temp dir, are protected reads: they hold every other session's temp dir, and
  the sealed files and ledgers, an MCP server's approved variables among them.
- Claude Code applies its own `disallowedTools` deny rules first (live: a Read of a space-named protected
  directory was denied by a rule, and the guard never saw it). For the calls that reach the guard's `PreToolUse`
  hook, it resolves every file-tool path through links, and refuses an edit of any `.git` folder or gitfile, at
  any depth and in any letter case, as written or by real path (a vendored repo's `.git/hooks`, a submodule's
  `sub/.git`), and protected real paths. An edit's path is its tool's own field: `notebook_path` for
  NotebookEdit, `file_path` for the rest (`editPathOf`). A path it can't resolve exactly is refused: a link loop, `..` past a missing
  part, a part it can't examine (`WriteAccess` is `ok`, `git-internal`, `claude-protected` or `unresolvable`).
  The same judge serves chats and Codex patches; a chat the builder turned Full access on for never calls it
  (`decisions/2026-11-24-a-chat-the-builder-turns-full-access-on-for-runs-as-claude-code-does.md`).
- **A Grep, Glob or LS of a directory that holds a protected root is refused with no card.** This narrows lane
  sandbox spec D8, which sent every read outside the checkout to the broker: a tree search of an ancestor would
  read the protected root, so no approval can make it safe. A data directory or account config directory inside the
  checkout therefore makes every Grep, Glob or LS of the checkout root refused as containing protected paths.
- **Stored rules.** A main-era "always allow" rule with no pattern for Read, Edit or `SandboxNetworkAccess`
  matches nothing under the sandbox; with the switch off it allows the tool, as on main. A path rule matches one
  exact real path for edits, and a real path and everything under it for reads. A Read or Edit whose path the
  broker can't judge (none given, or judging failed) is refused with no card.
- **Secret files.** `.env*` at any depth (case-folded; `node_modules` and `.git` aren't walked) is kernel-denied,
  listed in `disallowedTools` and judged by real path; a secret that is a directory is closed with its tree, to
  the judge and in a `Read(<path>/**)` rule beside its own. A `.env*` link is denied by its own path and by the
  real path it leads to, wherever that is; a link that can't be resolved (dangling, or a loop) reads nothing and
  is skipped. In a pass, where the builder is in the session, a Read of one of the checkout's own `.env*` files
  (a file, or a file in a `.env*` folder, whose real path is in the checkout) asks the builder on a card instead,
  as in Claude Code. Its `disallowedTools` rule stays, because Claude Code's Grep and Glob run ripgrep in its own
  process and honour only that rule (a Grep over `.` with `glob: ".env*"` would otherwise print the file with no
  card), and a deny rule beats a hook's `ask`. So the guard asks, the PreToolUse hook settles the call itself
  through the broker (`settleAsk` in `sessions/claude-session-hooks.ts`), and once the builder allows it the broker
  reads the file as a before-text is read (one plain file in the checkout, opened without following a link) and
  writes the text to a new file in the session's own `10db-read-<hex>` folder in the files root, which the kernel
  and the file-access judge close and no deny rule names; the hook answers `allow` with `file_path` pointing
  there. The folder goes with the session's sandbox and a stale one is swept. The kernel still denies the secret
  to commands, a search over it is still refused, and a `.env*` link out of the checkout stays a protected read
  (`decisions/2026-11-12-what-the-builder-allows-runs-as-in-claude-code.md`).
  The walk is asynchronous. A secret file whose path
  holds `*`, `?`, `[`, `]`, `{`, `}`, `\` or a newline refuses the lane: Claude Code drops the whole sandbox,
  without an error, on a value it can't parse (spike 14 check 11).

#### 10db's judge in the hook

**Built** (trust line T5). Where Claude Code's auto mode doesn't judge a call (a Codex-harness account, a model auto mode
doesn't run on, a call reported outside auto mode) the session's `judgeCall` does, after the guard leaves a call
open: `inbox/hook-judge.ts` runs the fast path (`trust/fast-path.ts`: a read, an edit in the checkout or the temp
dir, a read-only command, and never a name that may be a secret, a search over a folder, a history or diff dump, or
a Codex delete or move), then the `crosses_limit` decision through OpenRouter (`trust/crosses-limit.ts`). The call
goes to the model as fenced data, with the policy, the untracked and ignored entries the checkout held before the
session and the project's grants. `unsure`, an `allow` below the decision's floor and an input over 12 000
characters are limits. A judge that can't answer is the `rules` floor for that call, and for 60 s after a timeout or
an error; in a lane the floor's answer is the unattended skip. A session on 10db's judge runs Claude Code in `default` mode.

### 4.4 A lane's Bash and its children

|         | Today                                           | Design                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read    | everything the builder can                      | Every user-data root is denied (`/Users`, `/Volumes`, the shared temp roots), then the checkout, the toolchains and caches and the lane's own temp directory are allowed again. The protected reads stay denied whatever the project lists: the data directory, every config directory, `~/.claude.json`, `~/Library/Keychains`, `/usr/bin/security`, Tailscale's local API credentials (`/Library/Tailscale` and `tailscaled.socket`; any admin user can read the proof in `/Library/Tailscale`, and with localhost on it would let a command drive `tailscale serve` or Funnel) and the checkout's `.env*` files. Under srt (the gate) `security` still runs; the barrier is the denied `~/Library/Keychains`, and inside the gate `security` sees only the System keychain (measured). Spike 13 checks 2–4 showed that `denyRead` holds against 25 read routes, including links, archives, interpreters and alternate path spellings. |
| Write   | everything the builder can                      | Only the checkout and the lane's own temp directory. Inside the checkout, Claude Code protects `.git/hooks`, `.git/config`, the `.claude` settings files, `.claude/hooks` and `.mcp.json`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Env     | the login environment plus the account's secret | No credentials (R1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Network | anything                                        | Through the sandbox's proxy. The project's allowed domains open directly; any other host raises a `SandboxNetworkAccess` request that the broker answers (spike 13 check 9). Loopback is reachable only in a project that turns it on (D15). Whether name lookups can carry data out is §8 check 8.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Run     | anything; a card for what no rule allows        | The same, inside the sandbox. A setuid binary such as `ps` can't run (spike 13 check 10).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Under the lane sandbox (**built**), the design column holds for a lane's Bash:

- **Read.** The profile denies `/`, then allows back the system locations, the checkout, the toolchain reads, the
  lane's temp directory (which holds its package caches), and the project's read list (spike 14 check 5, the strongest form).
  The protected reads and the checkout's `.env*` files stay denied. A `.env*` link to a directory denies the
  directory; one that holds the checkout, a system location, a toolchain or the lane's own directories, or lies
  inside a system location or a toolchain, refuses the session, naming the link's target, rather than start a
  lane whose commands fail with no reason given. The checkout, toolchains and lane paths compare by their real
  paths as well as their spelling, so a toolchain reached through a link is caught too. A link to a file
  anywhere just denies the file. `/tmp`, `/var`
  and `/etc` are in the allowed system locations, and they reopen only the links to `/private/tmp`,
  `/private/var` and `/private/etc`: a canary under `/private/var/folders` stays denied. A Claude lane's profile doesn't grant
  `/private/tmp` itself; a ChatGPT lane can read and write it (§4.13).
- **Setup reads** (`sandbox/setup-reads.ts`, `setup-dir.ts`). What comes along (§4.3) opens read-only, never
  for writing, past the protected reads but never past a secret file, a toolchain secret or a sandbox root:
  - `~/.claude/skills` and `~/.agents/skills` open whole when a kept skill's real folder lies in them and no real
    directory directly in them is refused (a refused link doesn't count: the kernel judges a link by its real
    path, which stays closed); otherwise each kept folder opens alone, and with no kept skill in it a root stays
    closed. Each kept plugin's real install path opens, and so do link targets outside those roots.
    `collapseReads` drops every read under another, so 200 skills under one root add one entry. Under
    `~/.claude/plugins` only an installed version's folder (`cache/<marketplace>/<plugin>/<version>`) or one
    inside it opens; the plugin list and the marketplaces' clones stay closed.
  - `setupReadRefusal` refuses `/`, the home and its ancestors; a path under the home but under none of the
    setup roots that is `~/x` itself, under `~/Library` or under any dot folder of the home (`~/.ssh`, `~/.aws`,
    `~/.config/gh`, `~/.10db`); one under a protected read and under none of the roots; one that is, or holds, a
    protected read, a secret file or a sandbox root; and one that is, holds or lies under ground a lane writes
    (every checkout, the worktree root, the lane temp roots). The skill's folder and its `SKILL.md`'s folder are
    both judged.
  - Inside each opened read, every `.env*` file and folder, every `.git` (a cloned skill's remote URL can hold a
    token), the real path of a `.env*` link, and the real path of every link inside a `.env*` folder are denied
    as secrets, to the kernel, Claude Code's rules and the judge. A folder in a kept skill or plugin that can't be
    listed, a path the profile can't name (a glob character, `\` or a line break), or a `.env*` link that leads
    to the home, a checkout or a sandbox root, which a deny would close to the session, leaves that skill or
    plugin out, never the session. A plugin named `yours`, `project` or `10db-harness` is left out, and a
    wrapper takes the name in the plugin's id, never its manifest's.
  - A session's setup dir (`10db-setup-<hex>` in the files root, which no lane writes) is its own: made `0o700`,
    removed with its sandbox, and swept once its daemon is gone. The gate's and the repo MCP servers' profiles
    get no setup reads.
  - `test/setup-reads.seatbelt.test.ts` holds this against the real kernel: an opened skill and its script run,
    `~/.claude` beside it, a link to `~/.ssh` and a `.env` inside it stay denied, and 200 skills keep the profile
    small.
- **Write.** The checkout (Claude Code's own default) and the lane's temp directory, and nothing shared with
  another lane or the builder's own tools. In a linked worktree Claude Code also opens the worktree's own git dir for writing (`HEAD`, `index`, new files), except `commondir`, `config.worktree` and `gitdir`; see the linked-worktree bullet below.
- **Temp directory.** Each session gets its own, under `/Users/Shared/10db-<uid>/` (a ChatGPT lane's under `~/.10db/lanes/`; `decisions/2026-11-05-sandbox-files-leave-private-tmp.md`), through `CLAUDE_CODE_TMPDIR`. Claude Code
  falls back to the shared `/tmp/claude-<uid>` without a word when its own dir there, the path plus `/claude-<uid>`,
  is over 44 bytes (spike 14 check 10 measured the dir alone on Claude Code 2.1.310; 2.1.318 counts `/claude-<uid>`),
  so the daemon names each temp dir by six random characters and refuses to start a session whose path is longer.
  Unix sockets are allowed only there.
- **Package caches are per lane.** No writable cache that can hold code a later install or build runs is shared
  between lanes. npm's cache, node-gyp's headers, corepack's downloads, pnpm's store, state and cache, and
  cargo's `CARGO_HOME` live in `<lane temp dir>/cache` and go with the lane. A shared writable cargo home would
  let one lane write `config.toml` (a `rustc-wrapper`, a runner, an alias or `[env]`) or edit an unpacked
  crate's `build.rs`, which cargo doesn't recheck once `.cargo-ok` exists. The cost is measured: cargo's
  fingerprints include the registry's path, so a lane's `cargo check` of the Tauri crate downloads its crates
  and rebuilds all 239 of them every session, 30 to 37 s here, where an unchanged cargo home makes it a no-op.
  A read-only per-project cargo home that the daemon prefetched would remove that cost, but the prefetch would
  be a process outside the sandbox acting on a lane-written manifest, lockfile and `PATH` (a manifest's git
  source or alternate registry, a `rustc` on `PATH`, a lockfile swapped after a check), and Seatbelt can't
  limit its network to crates.io's hosts. The lane sandbox adds no unsandboxed process that acts on
  lane-writable input, so there is no prefetch. The gate runs under the sandbox too, with caches of its own
  (§4.7). Approved repo stdio MCP servers run under srt too, with only the hosts their approval names and caches of their own (§4.6). npm's cacache index lines carry only a hash of themselves (from the format, not measured),
  and pnpm 12.13.0 replaced a tampered stored file on reuse (measured), but neither cache is shared.
- **Toolchains.** A lane reads mise's state and cache dirs, `~/.cargo/bin`,
  rustup's home, each version manager's installs by its own layout, and the own files of each `PATH`
  entry under home; all read-only. It can also list mise's `installs` dir and its tool dirs, by name only.
  - **mise's config dir is never opened.** It can hold the age key (`age.txt`) and a global `config.toml`
    whose `[env]` often holds tokens, and mise's shims would apply that `[env]` to lane commands. Each lane
    gets its own global mise config in its temp dir (`MISE_CONFIG_DIR`, `MISE_GLOBAL_CONFIG_FILE`), holding
    the builder's global tool versions and nothing else, merged in mise's own order, measured with mise:
    `conf.d/*.toml` alphabetically, `config.toml`, `config.<MISE_ENV>.toml`, `config.local.toml`, then
    `~/.tool-versions`, the later winning. A tool key with inline backend options (`aqua:x[exe=y]`) is
    dropped. mise's system config is closed too: `/etc/mise` and `/private/etc/mise` are denied, and
    `MISE_SYSTEM_DIR` and `MISE_SYSTEM_CONFIG_FILE` point into the lane's own mise dir. No toolchain read
    equals, holds or lies under mise's config dir or global config file, whatever `MISE_STATE_DIR` or
    `MISE_CACHE_DIR` names. It holds no `[env]`, `[vars]`, `[tasks]`, `[hooks]`,
    `[settings]` or tool options such as `postinstall`. It is parsed with `smol-toml` and checked with zod.
    mise's age key and any file a `MISE_*AGE_KEY_FILE` names are denied by exact path. Measured under a
    Seatbelt profile built from the reads: `node`, `npm` and `pnpm` resolve through mise's shims with the lane
    config, and an `[env]` token in the builder's global config doesn't reach the command.
  - **mise's `installs` dir and its tool dirs can be listed, by name; no version opens whole, and its data
    dir stays closed.** mise lists `installs` and each `installs/<tool>` on every command, shims included.
    Without the listing every mise call prints `failed to scan installs/<tool>: Operation not permitted` per
    tool and exits (measured with mise 2026.10.11: `mise ls`, and a `cargo` or `pnpm` shim). Seatbelt allows a
    listing for an exact match of the directory, but srt renders a plain path as a subtree and only a pattern
    as an exact match, so the listing is granted as two patterns: the dir with its last character as a
    one-character set (`.../install[s]`) and its children (`.../installs/*`). Neither reaches into a tool
    dir's versions. Each version's contents open entry by entry (below), from what is installed when the
    profile is built, so a version installed later, its `etc/npmrc` and `lib/node_modules/npm/npmrc` included,
    stays closed; the profile writes no deny inside a tree it opened. The patterns are the only ones the
    profile holds, and only from `toolchainAccess`'s `listings`. Claude Code's sandbox takes them too
    (measured with Claude Code 2.1.312: the listings worked, a version dir and its `etc/npmrc` stayed denied,
    and the sandbox stayed on). `downloads`, `plugins` and the rest of the data dir stay closed and nothing
    under it is writable. The state dir stays read-only: mise's write of a `tracked-configs` link for the
    lane's config fails, which is only a warning, and `MISE_LOG_LEVEL=error` keeps it, and mise's other
    warnings, off every command (mise has no setting that mutes one warning; errors still print). Pointing
    `MISE_STATE_DIR` into the temp dir instead would also hide the builder's `trusted-configs`, so a project's
    own `mise.toml` would stop being trusted, and let a lane trust its own config.
  - **Other version managers' trees are not opened whole.** For nvm
    (`versions/node/<version>`) and volta (`tools/image/<tool>/<version>`) the daemon lists the installs by the
    manager's own layout, two levels down, and opens every entry of each version except `etc`, by its written
    path, and by its real path only when that stays inside the manager's home or another toolchain read (a
    version linked elsewhere opens by its written path, which the kernel refuses). It opens every entry rather
    than only `bin`, `lib`, `include` and `share` because some tools keep their binary at the install root
    (mise's pnpm and actionlint, measured). It also opens what each manager's shims read: mise's `shims` and
    each tool's `.mise.backend.toml`, nvm's `nvm.sh` and `alias`, volta's `bin`, `tools/user` and layout file.
    What is not listed stays closed: volta's `inventory`. rustup's home opens whole: its
    toolchains hold no registry config.
  - **A version that is a link** (mise adopts a rustup-managed rust as `installs/rust/<version>` linked to
    `~/.cargo/bin`) also opens by its written path when its real path is a granted read: the kernel checks the
    link itself before it follows it, and mise stats it. Because mise counts such an install as present only
    when the link leads to `$CARGO_HOME/bin`, the sandbox makes `<temp dir>/cache/cargo/bin` a link to
    `~/.cargo/bin`: mise then finds the install, and cargo still reads no config or credentials and keeps its
    registry and target caches in the temp dir. `~/.cargo/bin` stays read-only, so a `cargo install` fails.
  - **A manager's home** is the one its variable names (`MISE_DATA_DIR` or `XDG_DATA_HOME`, `NVM_DIR`,
    `VOLTA_HOME`, `RUSTUP_HOME`; mise's state and cache follow `MISE_STATE_DIR`, `MISE_CACHE_DIR` and the XDG
    dirs too), else its default. It needs no marker file, since Homebrew's nvm and volta leave none in it, but
    it must lie under home and be neither a broad dir (`~/.config`, `~/.local`, `~/.cache`, `~/Library`,
    `~/Documents` and the like) nor a protected read, under one or holding one.
  - **A `PATH` entry under home never opens whole.** Anything below it could hide a node install. Its own
    files open, and so do pnpm's own installs by layout, never their `etc`: its node installs
    (`nodejs/<version>`) and its self-updates (`.tools/<package>/<version>`). Its other subdirectories stay
    closed, pnpm's global CLIs under `PNPM_HOME` among them, and an entry that can't be listed opens nothing.
    A `PATH` entry inside any project's checkout or the lane temp root is dropped before anything is read or
    denied, so no lane can change another lane's profile or refuse its session.
  - The builder's own pnpm dirs (`~/Library/pnpm`'s store, its cache, and `~/Library/Preferences/pnpm`, whose
    `rc` can hold a token) are not opened: each lane has its own pnpm store and cache.
  - Measured under a Seatbelt profile built from the reads, run from a checkout outside home: `node`, `npm`,
    `npx`, corepack (from the registry, since Node 26 dropped it), pnpm through corepack, and a node-gyp native
    build that loads all work. nvm and volta are tested against their documented layouts only.
  - **Apple's `/usr/bin/git` and `make` are xcrun shims.** Each call looks its tool up through a cache file
    named `xcrun_db-<random>` in the per-user Darwin temp dir (`getconf DARWIN_USER_TEMP_DIR`, under
    `/var/folders`), which no sandbox can write and `TMPDIR` doesn't move. Without a cache every call prints
    `couldn't create cache file ... (errno=Operation not permitted)` and repeats the lookup, which made a
    git-heavy test run past its timeout. xcrun reads the variable `xcrun_db` for the file's path (measured: with
    it set, the cache is created there), so the sandbox points it at `<temp dir>/xcrun_db`, inside the temp dir
    every sandbox already writes. No write is opened anywhere else, and the cache goes with the temp dir. xcrun
    execs the tool the cache names, so only the sandboxed shell gets the variable (the env file and a gate's
    inner env); a lane's session env, which Claude Code and its git run with outside the sandbox, never does
    (see Environment).
- **Registry tokens and keys.** A node install's global `etc/npmrc` is never opened. Denied by exact path, with
  no walk: each version's `etc/npmrc` and npm's builtin `lib/node_modules/npm/npmrc`, by both spellings (a
  version linked into a Homebrew keg keeps its `etc` there); the npmrc files of each `node` on the lane's
  `PATH`, under the prefix `PATH` names and its real prefix; those of each install prefix (`/usr`,
  `/usr/local`, `/opt/homebrew`, `/opt/local`) and each direct child that holds `bin/node`, never a temp or
  other lane-writable dir; cargo's `credentials`, `credentials.toml`, `config` and `config.toml` in `~/.cargo`
  and in the login's `CARGO_HOME`; and mise's age keys. A missing file is denied, since it may appear later; a
  link is denied by its path and, when it leads to a regular file, by that file's real path; a directory there
  is left out, so lane-made junk can't refuse a session; a name the profile can't hold refuses the session,
  naming it. No toolchain read equals or lies under one of these files, and a toolchain secret that holds the
  checkout, the temp dir or an extra read refuses the session with its own message, apart from the `.env*`
  one.
- **Network.** `allowedDomains` holds the hosts the project's stored rules allow. An unlisted host raises a
  `SandboxNetworkAccess` request: the broker denies it at once, raises one card per host per session, and the lane
  retries after the answer. Allow once reaches only a session that is still running. Allow for the project stores
  a rule that the next session's profile lists. A host the profile can't list, a name with an underscore or an
  IPv6 address, is stored too, and the broker allows each request for it without a card. The card stays open
  after the session ends. A chat's connection waits on its card instead, which goes when the connection or the
  session stops waiting. The host arrives bare, with no port and no trailing dot (measured live). Loopback is off unless the project turns on "Let lane
  commands use localhost" (Settings › General, D15), read when each session starts.
  The builder can also allow a host ahead of a card (Settings › Network hosts, `GET/POST/DELETE
  /projects/:id/network-hosts`). It stores the same project-wide `SandboxNetworkAccess` rule an Allow for the project
  card stores, so it has the same trust, and a gate's profile lists it too, which is how a gate that reaches a host
  (cargo: `index.crates.io`, `static.crates.io`) can pass. It refuses what the
  profile can't list, loopback, `*` and a whole top-level domain
  (`decisions/2026-10-29-project-network-hosts.md`). Adding a project also allows the registries its lockfiles, package
  manager settings and toolchain files name, found by reading them as text (no link followed, in a file's name or any
  folder on its way) and keeping only each URL's concrete host (never a token, a path or a `*` pattern). That is the
  only time the files allow anything: afterwards a lane may have written them, so Look Again in Settings only lists the
  hosts they name that are not allowed, and the builder allows each one by name. A host denied to a gate, or to the
  worktree install that runs under the gate's sandbox, raises one card for the project, read from srt's debug line, and
  a lane's card recommends Allow when the reading made at add time names the host
  (`decisions/2026-10-29-network-hosts-from-package-files.md`).
- **Run.** `autoAllowBashIfSandboxed` is off, so every command Claude Code doesn't treat as read-only reaches the
  broker. It allows the command without a card unless it is a hazard or something unread could make it one
  (`decisions/2026-10-28-broker-unread-arguments.md`): a program it can't name (`$CMD`, a substitution, a glob, a
  wrapper such as `sudo` or `noglob`), a script it can't read (`eval`, a shell's `-c` text or piped input), a
  structure the parser isn't sure of (an open quote, a case, a function), a process substitution, or an argument
  that could select a hazard form of a program that has one (`pnpm $x` could be `pnpm add`, `pnpm exec $x` could be
  `pnpm exec drizzle-kit generate`; the forms come from the project's hazards). An unread argument to any other
  program (`cd $d`, `eslint $f`) does not earn a card. This is a best-effort scan of the command's text, not a
  proof: a hazard run through a runner the scan does not look through (it reads through `env`, `mise x --`, `corepack`, `arch` and `script`), a flag value in a program with no flag table, and a program
  that runs a hazard on its own are known gaps (the decision names them), and the sandbox bounds what they can
  do. An approved pnpm 12 install fails in a lane's sandbox: pnpm takes its store operation lock in a fixed
  `/private/tmp/pnpm-store-operation-locks-<uid>` and ignores `TMPDIR` and its store settings for it (measured:
  pnpm 12.13.0 under a Seatbelt profile fails with `ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK` without that
  directory and installs with it). That directory is shared with every lane and the builder's own pnpm, so a lane's
  profile keeps it closed, and the pnpm hazard card says to run the install outside the lane or use npm. A package-install gate may write
  it (`openPnpmLockDir`, which refuses a link or a directory open to other users); afterwards `sweepPnpmLockDir` never looks into it in
  place: it renames it into a private directory under the lane temp root and removes only that moved name (§4.7).
  Package-install runs hold the directory by count (`acquirePnpmLockDir`): the first sweeps and opens it, the last
  out sweeps it, so overlapping installs never lose it. An install's node is the project's pin, found by the daemon,
  not the lane's own `mise.toml` (`decisions/2026-12-03-an-install-runs-on-the-node-the-project-pins.md`).
- **The git dirs are read-only to lanes.** Only the daemon writes git state. Claude Code opens the checkout,
  `.git` included, and a linked worktree's own git dir for writing; the profile denies writes to the checkout's
  git dir, its common dir and `<checkout>/.git`, file or directory, wherever the git dir lies, and to those of
  every other registered checkout, so a project nested inside this checkout keeps its git state too. Every
  other registered checkout that isn't this one's ancestor is read-only as a whole, for lanes and gates alike,
  so a lane can't edit the files of a project nested in its checkout either. A lane can't move HEAD or a
  ref, stage, or plant config, hooks, alternates or attributes. Its read-only git still works: the env sets
  `GIT_OPTIONAL_LOCKS=0`, so `git status` doesn't try to refresh the index, and the live test runs `git status`,
  `git diff` and `git log` with the dirs read-only. Re-run it after each Claude Code or SDK upgrade.
- **The profile is validated.** An invalid value drops the sandbox without an error (spike 14 check 11), so the
  daemon builds the profile from paths, host names and variable names only, checks it against a strict schema
  before the session starts, and `apps/daemon/test/lane-sandbox.live.test.ts` (run with `TENDB_LIVE_CLAUDE=1`,
  not in `make gate`) proves the built profile against the real Claude Code with canaries.

### 4.5 Repo settings and hooks

- **Today:** the repo's `.claude/settings.json` loads. The billing check refuses three things:
  - `env` families that change billing;
  - credential helpers;
  - `disableAllHooks`.

  It doesn't refuse `hooks`, `permissions` or `sandbox`. So a lane holding the `harness` claim can edit the file
  and give the next session in that checkout either of these:
  - a hook that runs outside every sandbox;
  - allow rules that skip cards.

- **Design:** no setting from the repo may run a command outside the sandbox, widen the sandbox or the
  permission rules, or turn off a check (R7). **Built**: a lane loads no repo setting at all (§4.3).

### 4.6 Repo MCP servers

- **Approval:** a stdio server runs only after the builder approves its config, keyed by a hash of its command,
  args, env, URL and headers, and of the hosts `.10db/mcp-hosts.json` names for it
  (`decisions/2026-10-27-mcp-approval-hosts.md`). Its tools go to cards. The hash doesn't cover the code the command runs: an
  approved `node scripts/mcp.js` runs whatever the lane last wrote to that file. So the server runs under srt.
- **Built** (decision 133, `sandbox/mcp-sandbox.ts`): each approved stdio server runs under srt like the gate
  (§4.7), one sandbox per server and session, made with the lane's own (`LaneSession.mcpServers`) and removed
  with it. An http or sse server is a connection Claude Code makes, not a process, so it needs none.
  - **Launch.** Claude Code runs `/usr/bin/env -i PATH=<system> HOME=… CLAUDE_CODE_TMPDIR=<its temp dir>
    SRT_DEBUG=1 <node> -r ~/.10db/run/10db-mcp-<hex>.cjs <srt.mjs> --settings <sealed file> -c <inner>`, so the
    session env Claude Code merges into a server's never reaches srt's host. srt and node are the daemon's own
    (`sandboxRuntimeFor`), refused when they lie where a project writes. `SRT_DEBUG` changes only srt's
    logging. The `-r` file is a refusal preload (`sandbox/mcp-refusals.ts`) that node runs in srt's host,
    outside the sandbox. It is safe for the reason the other sealed files are: 10db writes it with `wx` and mode
    0400 directly in the files root (`~/.10db/run`), outside every temp dir, in no sandbox's writable dir and
    closed to every profile, so no lane or server can replace or edit it, and the after-crash sweep removes it
    by exact name. Its only input is the log path the daemon chose; nothing of the server's is in its source. It
    drops srt's `[SandboxDebug]` lines from stderr and appends each host srt's proxy refused
    (`Connection blocked to h:p`, `HTTP request blocked to h:p`), once and at most 50, to a per-server
    `10db-mcp-<hex>.log` in the files root too (0600, made with `wx`). Inside the sandbox, `/usr/bin/env -i <srt's proxy variables> /bin/sh -c '. <env file> && exec "$@"'`
    keeps srt's proxy variables by name and sets the rest of the server's env from a sealed file (mode 0400, in `~/.10db/run`, outside every temp dir), and execs
    the command, so srt's TERM reaches it when Claude Code stops it. No approved value is on a command line: a stdio
    server whose command or args hold `${` is ignored when the config is read, with a card saying values reach
    it only through its env block. The gate's signal wrapper isn't used: it exists so a killed gate fails its
    verdict, and no verdict reads a server's exit status.
  - **By type.** A session takes a stdio server only as a `SandboxedMcpServer`, an object whose launch is a
    private field and whose constructor takes a key only `mcp-sandbox.ts` holds, so a copy or a look-alike
    neither typechecks nor carries a launch. With no lane sandbox (fake sessions, tests) an approved stdio
    server is left out and named in the prompt. A server whose sandbox can't be built (an approved value with
    a control character) is left out, named in the prompt and on a card, and the session starts.
  - **Profile.** The lanes' reads and protected reads, the session's account config dir included, with the
    `.env*` and toolchain secrets denied. It writes only its own temp dir, not the checkout: a server has no
    reason to write the repo. Every registered checkout's git state and srt's `/tmp/claude` are denied, and
    Unix sockets work only in its temp dir, so Docker's and the SSH agent's stay closed. It reaches the hosts its
    approval names and no others, not the project's: `allowedDomains` is the approval's list under
    `strictAllowlist`, empty when it names none. A host is a DNS name or `*.` and a domain (every subdomain,
    not the domain itself); IP addresses, ports and `localhost` names are refused when the file is read, and
    srt refuses an allowed name that resolves to loopback, link-local, metadata or this Mac's own addresses,
    dialing the address it checked. A name that resolves to a private range is let through, as for lanes. It
    never gets loopback, whatever the project's switch: other sandboxes' proxies listen on localhost, and
    through them it could reach hosts its approval doesn't name.
  - **Env.** The lanes' allowlist of the session env (no credentials), the sandbox's own variables
    (`prepareCommandEnv`: package caches in its temp dir, mise, `xcrun_db`, `GIT_CONFIG_GLOBAL=/dev/null`,
    `TENDB_SANDBOX=1`), `NODE_USE_ENV_PROXY=1`, `TMPDIR`, `PATH`, `HOME` and the approved variables, and srt's
    proxy variables (`HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY`, `GRPC_PROXY` and their lower-case
    forms). Their URLs carry srt's proxy token, which srt itself passes to `env` on a command line for the
    instant before it execs; the inner `env -i` passes them the same way, for no longer. The token stays in the
    server's env for its life (Residuals).
  - **AWS credentials, never `~/.aws`.** A server whose declared env sets a literal `AWS_PROFILE` gets, in place of
    the profile, that one profile's short-lived credentials, which the daemon exports outside the sandbox with the
    `aws` of the fixed install prefixes (`environment/aws-credentials.ts`). `~/.aws` stays unreadable to it: the
    SSO token there gets credentials for every role the builder holds. The grant is in the config hash, so an
    approval given before it asks again, and the card says what the server gets. The credentials live in its
    sealed env file and last the role's session (an hour on the Orgtools permission sets).
  - **configd.** A server's profile opens the Mach service `com.apple.SystemConfiguration.configd` (a lane's
    commands don't get it): uv's HTTP client reads the system proxy settings through it and crashes without. It
    tells the server how the Mac's network is set up, and opens no route past srt's proxy.
  - **Package fetching.** A server that downloads its package when it starts (`npx -y <package>`, `uvx`,
    `pnpm dlx`) reaches the registry only when `.10db/mcp-hosts.json` names it (`registry.npmjs.org` for
    `npx`); otherwise it fails to connect unless the repo installs the package. 10db doesn't recognise such
    commands: a person writes the registry in the file and the builder approves it on the card. The session's
    prompt and log name a server that failed to connect. For a host srt's proxy refused, the daemon polls the
    server's refusal log every two seconds, and a last time before the log is removed, and reads it as
    untrusted input: it keeps only whole lines that are host names (lower case, at most 253 characters, once
    each, at most 50) and warns `{ server, host }` with `REFUSED_MESSAGE`, which says to add the host to the
    server's entry in `.10db/mcp-hosts.json`. A client that ignores the proxy variables and dials
    out itself is refused by Seatbelt.
  - **Measured** (`test/mcp-sandbox.seatbelt.test.ts`, macOS, in `make gate` and CI's macOS job): srt adds
    nothing to a server's stdout, whose JSON-RPC `initialize` answer is its only line. Reading a canary in home,
    home itself and `~/.ssh`, another server's sealed env file and the lane's `CLAUDE_ENV_FILE`, writing home,
    the checkout, `.git` and outside the temp dir, a direct connection to `1.1.1.1` and one to localhost with the
    project's switch on are refused; `GH_TOKEN` and an AWS key don't arrive; reading the checkout and its own
    env file, writing its temp dir and its approved variable work, and the TERM sent to srt reaches it. A `CONNECT`
    through srt's proxy to an approved `.invalid` name and to a subdomain of an approved wildcard passes the
    allowlist; one to the wildcard's own domain, to an unapproved name, and every one from a server approved
    with no host, gets srt's `blocked-by-allowlist` refusal. The refusal log then holds the hosts srt refused
    (`other.invalid`, `wild.invalid`) and no approved one.
  - **After a crash.** A daemon that starts claims its three sandbox roots, `/Users/Shared/10db-<uid>`, `~/.10db/lanes`
    and `~/.10db/run`, before any session or gate starts (`claimSandboxRoots`): in each it removes this user's lane
    temp dirs (six random characters) and sealed files and refusal logs (`10db-env-`, `10db-gate-`, `10db-mcp-`),
    each by its exact name and its own kind, never following or removing a link, and leaves the process ledgers for
    the reap that stops what they name. It then marks the root with its pid (`10db-daemon-<pid>`), and a daemon with
    another data dir that finds a live mark sweeps nothing, since that daemon's sessions may be running.
- **Residuals:** an approved variable reaches the server and can leave through its tool results (§7) or to
  the hosts its approval names; a wildcard over a public suffix (`*.github.io`) opens every site under it; srt's
  proxy token is in the server's env, so a lane that rewrites the server's code can have a tool return it and,
  with the project's loopback switch on, reach the server's approved hosts through its proxy; a server that
  needs a host its approval doesn't name fails (§7); a server that
  ignores both a closed stdin and TERM after claude dies keeps running, sandboxed, while its temp dir is
  removed; and a daemon run from source inside a project's checkout refuses that project's sessions that have
  an approved stdio server, as srt then lies where a lane writes.

### 4.6.1 Your MCP servers

The servers the builder installed in `~/.claude.json`, `~/.codex/config.toml` and the plugins they enabled
(`decisions/2026-11-14-the-builders-mcp-servers-run-outside-the-sandbox-from-home.md`). They are not repo servers:
they run as Claude Code and Codex run them.

- **Reading:** the daemon reads the two files and the plugin folders with the safe reader. A file or plugin
  folder whose real path a lane can write is left out. No agent reads them: both stay protected reads. Settings
  shows names, never a secret value.
- **Approval:** per server, in Settings › MCP Servers, keyed by a hash of its command, args, working folder, tool
  filters, non-secret env values, URL and header names. A changed config is `Changed` and asks again; a rotated
  secret doesn't.
- **Launch** (`sandbox/your-mcp-launch.ts`): outside srt, from the home, through `env -i` with the env in a sealed
  file in the files root, so no value is on argv. Codex gets the same launch as its `mcp_servers` entry, with no
  `env` block.
- **Refusal** (`sandbox/lane-writable.ts`): the command, each argument piece (split on `= , : ;`, quotes,
  brackets and whitespace, also after a flag), the working folder and a declared code-loading variable are
  resolved against the working folder with `~` expanded, case folded and links followed, a dangling link by its
  target. A piece under a lane-writable root (every checkout, the worktree base, every lane temp root, the system
  temp dirs) refuses the server, naming the field. `PATH` loses entries a lane can write; a login code-loading
  variable that points there is dropped and named.
- **What a lane can't reach:** the server's env and arguments (process info outside the sandbox), its env file
  and the files root, `~/.claude.json` and `~/.codex/config.toml`. Live rows measured this on Claude lanes, Codex
  lanes and Codex explore threads (`test/lane-sandbox.live.test.ts`, `test/codex.live.test.ts`); the Seatbelt
  test covers srt (`test/your-mcp.seatbelt.test.ts`).
- **Loopback:** a remote server on this Mac that sends headers or a credential in its URL is left out while any
  project's lanes may bind local ports, since a lane could listen first.
- **The policy line:** the judge is told these tools act outside the sandbox with the builder's access, and
  weighs each call with it.
- **OAuth sign-ins and connectors:** a server that signs in with OAuth uses the sign-in its own agent keeps, and
  10db never touches a token (`decisions/2026-11-14-mcp-sign-ins-stay-in-each-agents-own-store.md`). A Claude plan
  session also gets the account's claude.ai connectors through a probe under `strictMcpConfig`, which stays on
  (`decisions/2026-11-14-claude-ai-connectors-are-relayed-under-strict-mcp-config.md`). Connector tools act with the
  builder's access and take the same guard and judge path. Live rows check that no lane probe reaches the login
  keychain, its Claude and Codex entries, or a token file.

### 4.7 The gate and the git hooks the daemon runs

- **The gate, built (decision 132):** a task's gate at its green run and a batch's at ship run
  `/bin/sh -c <gateCommand>` in the checkout under srt (`@anthropic-ai/sandbox-runtime`, Seatbelt), in its own
  process group, from `sandbox/gate-sandbox.ts`. `createGateRunner` takes its sandbox, or an explicit `null`
  that only tests pass; the daemon's `sandbox` option builds the lane and the gate sandbox together and is null
  only for fake sessions (`TENDB_FAKE_SCRIPTS`, development and e2e only), whose gates then run unsandboxed
  (§7).
  - **The engine.** srt's own command line, which the app carries beside the daemon (`srt.mjs`), runs once per
    gate with a sealed settings file (mode 0400, in `~/.10db/run`, outside every temp dir), so each
    run has its own proxy and allow list. srt in-process would share one proxy and one set of settings across
    every project's gates. srt's host, the shell it starts the sandbox from and `/usr/bin/env` run outside the
    sandbox with only a system `PATH`, `HOME` and srt's temp variable; the gate's env is set inside it.
    Because they run outside it, a gate run refuses an srt or node that lies, as written or through a link, at
    or under a registered checkout or the sandbox temp root, and the bundle runs only its own `srt.mjs`, never
    one found in a `node_modules`. The bundle also carries srt's Java proxy agent beside it, where srt looks
    first; without it srt runs `npm root -g`, unsandboxed, from the gate's checkout.
  - **The verdict.** srt exits 0 when its own child dies by SIGTERM or SIGINT, so the command is never that
    child: a shell that traps both waits for it and exits 143 or 130, and a gate killed by a signal fails. When
    srt closes, the runner kills the gate's process group, so nothing the gate left running outlives its
    verdict. The run's temp dir is then removed by child processes, off the daemon's event loop.
  - **Reads** are the lane profile's, built by the same code (`buildLaneProfile` over `projectAccess`): deny
    `/`, allow back the system locations, the checkout, the toolchains by layout and the run's temp dir, and the
    project's stored read paths. The protected reads, the checkout's `.env*` files and the toolchain secrets stay
    denied. No home path opens but the toolchains: not `~/.ssh`, `~/.config` or the data directory.
  - **Writes** are the checkout and the run's own temp dir, made under `/Users/Shared/10db-<uid>` for the run and removed
    after it, holding its package caches (`CARGO_HOME` included, so cargo builds from scratch each run). Every
    registered checkout's git dir, common dir and `.git` are denied, every other registered checkout that isn't
    this one's ancestor is denied as a whole, and so is srt's shared `/tmp/claude`.
    Inside the checkout srt itself refuses writes to `.git/hooks`, `.git/config` and shell startup files at any
    depth, so a gate can't create a repository there.
  - **Env** is the lanes' allowlist of the project env, plus the sandbox's own variables (the package caches,
    the mise config, `MISE_LOG_LEVEL=error`, `xcrun_db`, `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_OPTIONAL_LOCKS=0`, an empty `XDG_CONFIG_HOME`,
    `TENDB_SANDBOX=1` and `TMPDIR`). No `GH_TOKEN`, `SSH_AUTH_SOCK`, cloud key or account variable. srt scrubs
    nothing, so every variable arrives (measured).
  - **Network** goes through srt's proxy, with `strictAllowlist`: only the project's stored hosts, the same list
    its lanes get. Loopback only when the project turns it on. Unix sockets only in the run's temp dir, so never
    the SSH agent's, and Docker's only when the project's Docker switch is on
    (`decisions/2026-11-08-a-project-turns-docker-on-for-its-gate-and-lanes.md`; `daemon/auto-docker.ts` turns it
    on when the gate command on the base branch calls docker, with a card). With it off, a `docker` that refuses
    leads the gate's `PATH`: when the gate runs it,
    the evidence ends by saying Docker isn't available to sandboxed gates. A library that opens the socket
    itself gets the kernel's refusal and says so in its own words.
  - A profile the sandbox refuses (a `.env*` link to a toolchain, a variable with a control character) fails
    the gate with exit 126 and the reason in its evidence; nothing runs.
  - `apps/daemon/test/gate-sandbox.seatbelt.test.ts` runs the real srt on macOS in `make gate` (skipped on
    Linux and inside a sandbox, where Seatbelt can't nest): a canary in home, `~/.ssh`, `~/.config`, writes
    outside the checkout and to its git state, `GH_TOKEN`, an AWS key, the SSH agent's variable and socket,
    Docker's socket, a host off the list, a direct address and loopback with the switch off all fail, while a
    normal test command passes. A gate that kills its own group with SIGTERM or itself with SIGINT, and one
    whose srt is sent SIGTERM, all fail. CI's macOS job runs it, with the sandbox's unit tests. `apps/daemon/scripts/sandboxed-gate.ts` runs a project's gate this way by
    hand.
- **The daemon's git, built (D13):** it runs no hook, filter, attribute-selected driver, fsmonitor or submodule
  git. The surface is switched off, not checked for, and git itself handles every path:
  - every call reads no attributes (`GIT_ATTR_SOURCE` at the empty tree, `core.attributesFile=/dev/null`), so
    no filter, driver or line-ending conversion is selected whatever config names. It passes
    `core.hooksPath=/dev/null`, `core.fsmonitor=false`, `submodule.recurse=false`, `core.protectHFS` and
    `core.protectNTFS`, drops every `GIT_*` variable but the global and system config selectors (and, for
    fetch and push, the builder's ssh and askpass ones), and is killed after 60 s. `gh` gets the hook and
    fsmonitor config through `GIT_CONFIG_COUNT`. Every call, local and network, runs the one git resolved at
    startup from fixed install prefixes, in order `/opt/homebrew/bin`, `/usr/local/bin` and `/usr/bin`, never
    the login `PATH`, which can name a directory a lane writes (under `pnpm dev`, a checkout's
    `node_modules/.bin` leads it). It is the first that passes a behaviour probe, kept by the path it was found at, which a `brew upgrade` and its
    cleanup leave in place (the Cellar file a prefix link points to is deleted, the link isn't), and which no lane
    can write: in a
    scratch repository whose `.gitattributes` selects a filter, `check-attr` under `GIT_ATTR_SOURCE` at the
    empty tree must say `unspecified`. The global `--attr-source`, and `GIT_ATTR_SOURCE` with it, arrived in
    git 2.41; Xcode's git 2.39 fails the probe, and with no git that passes the daemon refuses to start, naming
    the gits it found and how to install one. `DEVELOPER_DIR`, `SDKROOT` and `TOOLCHAINS` are dropped from every
    git call, the probe's included, and from gh: they steer Xcode's `/usr/bin/git` shim to another git per
    spawn. `runGit` takes the binary as a required argument, gh runs with that git's directory first on its
    `PATH`, and the system check reports the git and gh the daemon resolved, so no daemon process runs a git
    found on the login `PATH`. docker is looked for the same way: the install prefixes, then `~/.docker/bin`,
    which no lane writes. claude and codex are 10db's own pinned copies, fetched into `<data dir>/tools`,
    checked against the checksum recorded in `environment/agent-pins.ts`, read-only and in every sandbox's
    `denyWrite`; no session runs the builder's own installs (`decisions/2026-11-08-10db-runs-pinned-copies-of-codex-and-claude-code.md`).
    One thing runs those: 10db's own server is added to and taken out of the builder's settings with the `claude` and
    `codex` their terminal runs, never one in a folder a lane writes
    (`decisions/2026-12-25-10db-adds-its-own-tools-to-claude-code-and-codex.md`).
    `TENDB_CLAUDE_PATH` runs another claude in place of the pinned one;
  - once a checkout is pinned, every call runs with `GIT_DIR` at the pinned git dir and `GIT_WORK_TREE` at the
    checkout, so git never reads the `.git` gitfile again and a linked worktree's `commondir` comes from the
    read-only git dir; a lane can't swap the gitfile between two calls, and the profile denies writes to it.
    The pin is read once per operation and every call in it uses that one. `check-attr` for the filter refusal,
    the one call that reads attributes, runs the same git in the same git dir;
  - an attributes file in the git dir (`info/attributes`) is the one source that setting can't switch off, so
    a non-empty one refuses every call with a card;
  - a commit stages with `git add -A` on a private `GIT_INDEX_FILE` seeded from the branch tip (git writes
    nothing through a link and checks every path), refuses a changed gitlink or `.git`-like name, then runs
    `write-tree`, `commit-tree` and `update-ref --no-deref <branch> <new> <old>`. HEAD is never touched;
  - changes are found with `status --ignore-submodules=all` against a private index seeded from HEAD, so
    finding them never refreshes the checkout's own index. The daemon writes that index in three places
    only: a commit's `reset` of the paths it committed, so the builder's `git status` agrees, and a base
    merge's `update-index --refresh` and `read-tree -m -u` (below), all under the hook and fsmonitor config;
  - a batch's new branch is made with `update-ref` and checked out with `read-tree -m -u`, which runs no hook;
  - before each gate of a worktree batch, its base is merged into its branch (`mergeIntoBranch`,
    `decisions/2026-10-29-gate-with-base.md`): `merge-tree --write-tree`, which writes objects only and, with no
    attributes, runs no merge driver; `commit-tree` with the branch as first parent, signed only as the
    builder's own config says; `read-tree -m -u` from the old tip to the merge, after refusing for an
    uncommitted change at a path it writes, or anything git doesn't track (an ignored file included) at a
    path it adds or where an added path needs a directory; then the compare-and-swap `update-ref`.
    A conflict it settles (`decisions/2026-10-30-a-batch-settles-its-own-conflicts-with-main.md`) is settled in
    objects too: `cat-file` reads the merged blob, `hash-object -w` writes the union, and a private index
    (`update-index --cacheinfo`, `read-tree --prefix`, `write-tree`) makes the tree; a generated directory's
    generator then runs under the gate's sandbox, as the install does, only once the worktree has no
    uncommitted change. `restoreDirs` puts a failed run's files back with `clean -f -d` and `checkout-index -f`
    over a private index seeded from HEAD, under the same no-attributes config, so a symlink the run left is
    removed, never written through.
    It writes the worktree's files and its own index. A task's start on the merged base is a commit
    `mergedCommit` keeps at `refs/10db/<level>/starts/<workstream id>`, unsigned and never pushed, touching no file,
    index or branch. A base whose tree asks for a filter is refused, as its push would be. The fetch before it
    runs one at a time per checkout;
  - a gitlink, a directory that holds `.git`, or a path whose attributes name a filter is refused with a card,
    never committed. The pre-push hook never runs; the shipping gate checks a batch before its push.
- **10db's own gate passes under it** (measured; `make gate` with loopback on and crates.io's two hosts
  allowed). Changes it took: e2e skips under `TENDB_SANDBOX=1` (§7); tests that need a setuid `ps`, the shared
  `/tmp`, the builder's real home, Seatbelt itself or gitleaks with Apple's git skip there and still run in CI;
  test daemons get the test's `TMPDIR` and no global git config; the e2e fixture repository lives in the temp
  dir; Babel is given its targets, so browserslist never looks above the checkout; Prettier skips
  `.env.example`, which the sandbox denies.

### 4.8 The daemon's network git and `gh`

- `gh` runs with the login environment, and its token is in the Keychain. Arguments are arrays and flags are
  fixed. Output is zod-parsed, and a PR URL must name the batch's repository.
- **Artificial Analysis key.** The desktop sends it once to `PUT /benchmarks/key`; the daemon writes the Keychain item `artificial-analysis-api-key` through the `Keychain` module (the key reaches `security` on standard input, never a command line), and the API answers whether a key is set, never the key. `DELETE /benchmarks/key` removes it. A daemon started with `TENDB_BENCHMARKS=off` reads no key.
- **GitHub sign-in.** `POST /github/signin` spawns the resolved gh with fixed arguments (`auth login --web --hostname github.com --git-protocol https --skip-ssh-key`) and no terminal, with the login environment. The daemon reads the one-time code and `https://github.com/login/device` from its output, parses them with zod, and shows them on the card; the token is gh's own, written by gh to the Keychain and never read by 10db. One sign-in runs at a time, Cancel or ten minutes kills gh, and there is no sign-out: the login is the Mac's.
- Lanes never push, in any delivery mode: the guard refuses `git push`. The daemon pushes, and only when a batch
  ships.
- gh runs in an empty directory of its own and always names the repository with `-R`, taken from origin's
  pinned push URL, so it runs no git in a checkout. A batch start checks origin's push URL against the pin
  first, so an origin added or changed since registration raises the Origin card, which offers it for trust.
  gh itself comes from the same fixed prefixes as the daemon's git, in the same order, resolved at startup by the
  path it was found at; every call runs that path, and the resolved git's directory leads gh's `PATH`, so any git
  gh runs is the daemon's one git. With no gh in those prefixes, each gh call fails as not installed and the
  system check reports gh missing.
- Fetch and push take the builder's credential helpers from its own config (system, global and the login
  environment's `GIT_CONFIG_COUNT` and `GIT_CONFIG_PARAMETERS`), URL-scoped ones such as `gh auth setup-git`'s
  included, read with the login environment the call runs in. They are re-emitted through `GIT_CONFIG_COUNT`,
  after an empty helper that resets the list, so a URL holding `=` stays whole, and `--` goes before the URL.
  A local or `file:` origin inside any registered checkout or a lane's temp root, read as written or through
  a link, is refused: its receive-pack hooks would run unsandboxed.
- Push and fetch go only to origin's fetch and push URLs as the daemon recorded them with the project's pin, in
  the form a strict parser printed, named explicitly; the config string itself never reaches the network call.
  A URL with userinfo (a user, password or token), or one that doesn't parse cleanly (`@`, `?`, `#`, a backslash,
  whitespace or a control character in a scheme URL), is refused with a card pointing at `gh auth`, a credential
  helper or ssh; an scp-style `git@host:path` is fine. If origin's URL changes, fetch and push refuse with a card
  until the builder re-trusts the checkout (D13, built). URL userinfo is also masked in every git error and log
  line, after the whole text is read and before it is cut short.
- They run with the builder's own transport programs pinned (`credential.helper` reset to the builder's own,
  `core.sshCommand`, `core.askPass`) and `protocol.ext.allow=never`. Before each, the config a
  lane could have written is checked against an allowlist, which refuses `insteadOf`, `pushInsteadOf`,
  `credential.*`, `http.proxy` and every include. A file counts as lane-writable when git read it at local or
  worktree scope, or it lies in the git dirs, any registered checkout or a lane temp root, read as written or
  through a link: a global include into another project's checkout is refused, and no program it names runs. The allowlist is defense in depth, not the boundary: it reads
  config in a process before the one that uses it.
- A branch whose tree selects a filter isn't pushed: Git LFS needs its pre-push upload, which reads lane-writable
  `.lfsconfig` for where to send objects. 10db refuses with a card and the builder pushes such a branch
  themselves; a batch can't start in such a repository either.

### 4.9 GitHub

- **It receives** the batch branch (every lane commit), the PR title and the PR body.
- **It runs** Actions workflows on the pushed branch, including workflow files a lane changed. A branch in the
  same repository gets the repository's secrets.
  - 10db's repository keeps none at repository level.
  - `release-bot`'s secrets are limited to `main` by a deployment-branch policy. They reach two jobs:
    release-please's, and the one that commits the notices file to a `renovate/*` branch, which checks nothing
    out (`decisions/2027-01-01-ci-writes-the-notices-on-a-renovate-branch.md`).
  - The Apple certificates are in `release` (`v*` tags and `main`, each run approved by the builder) and
    `main-signing` (`main` only). They reach only a job that installs nothing and runs nothing from the build, since
    a runner holds its job's secrets in memory
    (`decisions/2026-12-22-a-signed-app-takes-only-builds-its-own-team-signed.md`).
  - `release`, which holds the Apple signing secrets, deploys only from `v*` tags, and every run waits for
    the builder's approval.
  - `.github/repo-settings.json` declares both environments and `make github-settings` applies them.
  - A project 10db works on must keep its CI secrets in environments limited to protected branches. That is
    the builder's setup; 10db can't enforce it.
- **In the design**, a batch that changes `.github/workflows/**` or `.github/actions/**` stops for a card before the
  push, and every batch is scanned for secrets first (R12).
- **The boundary** for what reaches `main` is pull request review and the builder's merge.

### 4.10 A worktree is one more checkout

**Built.** In a worktree-mode project (`decisions/2026-10-27-worktree-lane-sandbox.md`) a batch's lanes, gate and MCP servers run in a git worktree under the daemon's worktree root. No rule above changes; the worktree is a checkout the existing rules already describe.

- **Its pin is made at creation and keyed by batch.** The daemon makes the worktree, so nothing is pinned on first use: the new worktree's git dir must lie under the project's pinned common dir and its common dir must be the project's, by device and inode, before any lane exists. The pin is stored as `checkout_pin.<batch id>` and found by the batch's `worktree_path`. A path at or under the root with no pin is refused with `GitTrustFailure.Unpinned`, so a directory someone else put there never gets a git call.
- **The root is lane-writable for config trust.** The hashed worktree root is among the lane-writable roots, so a config file or local origin inside a worktree counts as one a lane could have written (`laneWritableRoots`). A worktree's `.git` is a file, so no exemption for a `.git` directory applies to it.
- **The profile a worktree lane gets** is the one a lane of any checkout gets with the worktree as its checkout: the main checkout and every sibling worktree are other registered checkouts, read-only as a whole; the worktree's own git dir, its gitfile and the common dir are read-only (decisions 130 and 131). Every live worktree (a batch with `worktree_path` set) joins the checkouts handed to the lane, gate and MCP sandboxes.
- **The seed copy** (`delivery/worktree-seed.ts`) reads the main checkout, copies links as links without following them, skips FIFOs, sockets and devices, refuses to leave the worktree through a link, and runs nothing. A seed name is a directory name, checked when saved. No lane of a copy can write the main checkout, but a lane of the project's shared batch can, `node_modules` included, since a lane's write rule is "the checkout". A project holds a shared batch and copies at once (task placement spec §7), so a clone taken then could carry a dependency a shared lane edited into a copy whose gate runs it. The cut therefore clones nothing while the project has an unfinished shared batch (`CUTTING`, `OPEN`, `SHIPPING` or `FAILED`), nor once any shared lane has run in the project (`sharedLaneRan` in `@10db/db`: a workstream of a shared task that left `QUEUED`/`HELD`, or any session of one), because a shared lane's writes to the main checkout's ignored directories stay there after its batch ends and the frozen-lockfile install on a seeded copy reports an install that matches the lockfile as up to date without rechecking file contents (`decisions/2026-10-27-worktree-seed-by-clone.md`). In a pnpm project the dependency install builds `node_modules` from the copy's own lockfile instead, and every seed directory left unmade is named in a notice on the copy's tasks (option b of the spec). The clone holds no lock the shared cut takes, so the cut asks again after it: a shared batch that started meanwhile, or whose lane has run, makes it remove the seeded directories and take the same path. The cost is that a project that has ever run a shared lane never seeds a copy again; the install is slower, not wrong. This is the exposure the builder's own dev server and Your folder's gate already have from a shared lane, kept out of a copy.
- **A copy never writes the main checkout.** A copy's creation, lanes, gate, base merge, ship and removal use git against the copy and the common git dir; `fetch` writes only `refs/remotes/origin/*` there. A test compares the main checkout's HEAD, index and files before and after a copy's whole life with a shared batch open beside it (`delivery/placement-checkout.test.ts`). The daemon's per-repository lock serialises a copy's creation with a shared cut or switch back. The shared cut and the switch back refuse only while a lane works in the project's own checkout (`checkoutOf` is the project's `repoPath`); the sandbox rules are unchanged: a copy's lane is denied the main checkout and every other live copy, and a shared lane is denied every live copy.
- **The dependency install** (`delivery/worktree-dependencies.ts`) runs after the seed, through the gate runner, so under srt with the project's allowed hosts: `pnpm install --frozen-lockfile --ignore-scripts --ignore-pnpmfile`, which runs no repository code. The run (`packageInstall`) alone gets pnpm's lock directory (`<system temp dir>/pnpm-store-operation-locks-<uid>`, which pnpm picks regardless of `TMPDIR`) open for reading and writing; the daemon refuses a lock directory that is a link or not private, and removes whatever a run left there that is not a regular file (`decisions/2026-10-28-worktree-dependency-install.md`).
- **Removal** touches only a directory under the root that git lists as the project's worktree and that carries a `10db ` lock reason (`decisions/2026-10-27-worktree-removal-and-sweep.md`). Abandon and the startup sweep check for uncommitted changes themselves and keep a worktree that has any, or that git can't read, with a card. `SHIPPED` and `CLOSED` run `git worktree remove --force --force` with no check of their own: they rely on ship step 0's clean check, and so does recovery when it re-runs a removal whose clear did not land. A worktree's changes are read with the git dir checked to be a direct child of the pinned common dir's `worktrees` and its `commondir` file naming that common dir.
- **The pull request template** is read from the shipped commit through git, not from the checkout (`decisions/2026-10-27-pr-template-from-commit.md`).

### 4.11 10db's MCP server for the builder's own agents

**Built.** The builder's own Claude Code, Codex or other MCP client starts `10db-builder`, a stdio server of two tools, `tendb_read` and `tendb_run`, which run the 10db-task skill's commands ([one tool set](decisions/2026-12-25-an-agents-tools-are-the-commands.md); [what it is for](../builder-mcp.md)). 10db adds it to Claude Code and Codex itself ([how](decisions/2026-12-25-10db-adds-its-own-tools-to-claude-code-and-codex.md)).

- **Its calls are an agent's.** It sends the agents' token (`agent-skill-token`), so the daemon holds every call to the table of actions (`apps/daemon/src/api/actions/`): what an agent may do, what asks first and what is the builder's alone. A session's MCP token passes no route of the API, and a lane has neither token (§5) nor the data directory they live in.
- **The server is the builder's own process.** `builder-mcp.mjs`, run by a client with the app's `tendb-node`, reads `daemon.json` and `agent-skill-token` from the data directory on each call, so it carries the agents' token with the builder's own file permissions and nothing is copied by hand. It sends the token only to `127.0.0.1` on the port `daemon.json` names, and where that port is blocked signs a request through the daemon's file mailbox with it.
- **A live pid only.** It reads the token only after `kill(pid, 0)` shows the pid in `daemon.json` is alive; a crashed daemon leaves the file behind. It then reads `daemon.json` again and sends only if the pid and `startedAt` are unchanged. A starting daemon removes the old `daemon.json` before it writes its new token, so a reader that sees the new token finds no `daemon.json` or the new one, never the old one. A crash, a reused pid and a restart between the two reads therefore can't send a new token to the old port, which a lane with loopback allowed could have bound.
- **What a command prints may be a lane's words.** An Inbox card's text, a task's title, description and criteria, a goal, a proposal and a decision's rationale can all be written by a managed session, and `inbox` prints a card whole. A client that obeyed a lane's rationale would record a rule the lane may only propose, so the server's instructions say this text is data, and that a record saying the builder asked is not the builder asking. That is a rule for the client, not a control: the server can't tell a client that obeyed it from one that didn't.
- **Knowledge writes are an agent's and count at once.** They name the agent as who made the record, and a principle an agent records goes into every lane's brief. One that targets every project also goes into the builder's own later sessions, which no sandbox of 10db's holds ([how](decisions/2027-01-01-the-rules-for-every-project-reach-the-builders-own-sessions.md)); the agent that writes it here runs with the builder's own access already. A session inside 10db can't: a lane only proposes, and a chat asks the builder on a card that quotes the rule. Accepting or rejecting a proposal stays in the app.
- **An agent starts only what is ready.** `POST /tasks/:taskId/start` refuses an agent's call for a task that isn't Ready, held, or failed and started over (`apps/daemon/src/daemon/agent-start.ts`), so an agent filing tasks can't jump one past its dependencies. The builder's own Start takes any open task.
- **It exits on nothing it doesn't use.** It reads `TENDB_DATA_DIR` and no other daemon variable, and writes nothing to stdout but protocol messages.

### 4.12 The judge and OpenRouter

**Built** ([the decision](decisions/2026-10-31-openrouter-makes-routine-decisions.md)). The daemon asks a fast model one typed question for a routine decision, such as whether a change needs its review step. The judge (`judge/`) and the OpenRouter sync (`benchmarks/openrouter-sync.ts`) are the only code that calls OpenRouter; the sync sends the key and model ids only, and reads scores and per-provider speeds, which 10db shows and never routes on.

- **What leaves the machine.** The question 10db wrote and a state built from the task: its title, description and criteria, the changed file list and stat, the diff capped at 24 KB, and the gate's result. It goes to OpenRouter and the model's provider; TypeSafe does not train on it, and zero retention is enterprise-only. A decision set to another maker's decision model sends the same state to that maker, under its own terms (`decisions/2026-11-13-a-decisions-model-is-picked-from-openrouters-list.md`). Picking a model sends only the fixed test decision, and the list of decision models is read with no key. Nothing else is sent: no key but the request's own `Authorization` header, no environment, no path outside the repository, no lane transcript.
- **The key** is the builder's, in the login Keychain, as the secret of an `openrouter` account (`decisions/2026-11-12-settings-sort-by-what-the-credential-is.md`). The desktop sends it once to `PUT /accounts/:id/secret` and never holds it again; the API answers whether a key is set and never the key. The judge reads the key of the account it runs on, through the same fingerprint check a launch uses. It is read for each call, never cached, and scrubbed from any error text before it is logged or answered. `judge_calls` rows hold the question, the state sent and the answer, never the key.
- **`TENDB_JUDGE=off`** keeps a daemon from reading the key and from calling OpenRouter. The e2e web server, the live acceptance daemon and `pnpm dev` set it (`tests/repo/src/benchmarks-off.test.ts` checks).
- **A model answer can only skip a review.** The diff is text a lane wrote, and a System One model does not treat its state as hostile, so a steered lane could write a diff that talks the model into `skip`. The decision it feeds is limited to that: the gate has already passed, CI still runs, and the pull request still waits for the builder's merge. Every fallback (off, no key, timeout, error, an answer that does not parse or is under the floor) keeps today's rule. A model's answer never loosens the sandbox, the guard, a claim or a hazard.
- **Every call is logged** and shown in Settings, with what 10db did with the answer. Rows are deleted after 30 days.

### 4.13 A lane's Codex app-server process

**Built** for `codex_signin` accounts (`decisions/2026-11-05-chatgpt-plan-through-the-codex-app-server.md`,
`decisions/2026-11-05-codex-lanes-use-codex-sandbox-and-hooks.md`). A Codex lane runs `codex app-server --stdio
--strict-config` with `CODEX_HOME` set to the account's own home and `HOME` set to an empty folder in the account's
directory. The boundary is Codex's kernel sandbox, configured per lane as `permissions.lane`; the guard is a filter in
front of it.

- **The guard is a trusted `PreToolUse` hook,** a `/bin/sh` script that sends its input with `curl` to a Unix socket the
  daemon opens for the session in `~/.10db/run/`. Codex hooks fail open, so the script exits 2 whenever `curl` fails,
  and a stopped session closes its socket. `apply_patch` reaches the guard as one `Edit` per path; a tool the adapter
  doesn't know is refused.
- **A repository can't change how its lane runs.** Before `thread/start` the checkout is pinned
  `trust_level = "untrusted"` in the home's `config.toml`, so the repository's `.codex/` neither replaces the sandbox
  nor starts an MCP server outside it. A session whose start checks fail ends with `sandbox_refused` or
  `account_refused` before any prompt.
- **Credentials.** 10db stores no ChatGPT credential; Codex's login lives in the account's home, which the data
  directory already closes to lanes, and `~/.codex` and `~/.agents` are protected reads, as is the login shell's own
  `CODEX_HOME` when it moves a personal ChatGPT login elsewhere (`Launcher.loginCodexHome`). The Codex launch strips
  `OPENAI_API_KEY`, `CODEX_API_KEY`, `OPENAI_BASE_URL`, `CODEX_ACCESS_TOKEN` and `CODEX_HOME`, and commands inherit nothing
  but what 10db sets.
- **Network.** `network.domains` with `mode = "full"`. An HTTPS POST passes even in `limited`, since only plain HTTP is
  method-checked, so `limited` buys nothing. A wildcard host such as `*.example.net` matches hosts under the domain but not
  `example.net` itself, as srt does.
- **`/private/tmp` is open to every Codex command.** Codex's base policy allows it and nothing closes it, so a ChatGPT lane
  can read other software's temp files there, Claude Code's own included. 10db keeps its control files, ledgers and lane
  temp dirs elsewhere (`decisions/2026-11-05-sandbox-files-leave-private-tmp.md`). The daemon's own `tmpdir()` uses
  (its private git index, `gh`, the git version probe, the area namer's scratch) fall back to `/private/tmp` when
  `TMPDIR` is unset. Normally `TMPDIR` is under `/var/folders`, which Codex keeps closed.
- **What comes along.** The instructions travel as `developerInstructions` on `thread/start` and on
  `thread/resume` (both take it in 0.167.0's protocol), since Codex loads no `AGENTS.md` in a checkout pinned
  `untrusted` (live check L4). The setup's skill roots (the setup dir's `yours/skills` and `project/skills`,
  each kept plugin's `skills`, and last `codex-commands`) go to `skills/extraRoots/set` on the session's own app-server after the hook check
  and before the thread starts; a root Codex refuses ends the start `sandbox_refused` with no prompt. Only that
  thread's config sets `skills.include_instructions = true` (it takes effect per thread, live); every other
  thread keeps the home's `false`. The live rows list a skill through a root of links and run node and git with
  200 skills in the setup. Commands come as skills: `codex-commands/<name>/SKILL.md` carries each of the
  project's `.claude/commands` and each kept plugin's top-level `commands/*.md` (a regular file, never a link),
  with a one-line description naming whose command it is, since Codex expands a custom prompt only when a
  person types it. A command named like a skill already in a root, or marked `disable-model-invocation`, is
  left out. Agents don't come along: the lane home sets `agents.enabled = false`, since a Codex subagent shares
  its lane's 10db MCP token (`decisions/2026-11-30-codex-plan-reviewers-run-as-sessions-10db-starts.md`), and
  Settings › Trust says so. Codex gets no plugin hooks, and same-named skills across roots are not namespaced.
- **Known gaps, accepted.** `write_stdin` is not seen by the hook; there is no auto-mode classifier; a project's
  `.codex/` doesn't apply to its lanes.

### 4.14 A Plan conversation's session

**Built** (`decisions/2026-11-05-plan-runs-commands-and-project-tools-through-the-lane-broker.md`, Shape spec
§5.2). A Plan (Shape) session is a Claude Code session in `default` mode with no lane, claim or area. It holds the
project's code and talks with the builder; the builder accepts its plan before any lane runs a task from it.
On a ChatGPT account it is a Codex thread on the same read-only lane sandbox, with approvals closed and every call
sent through the guard hook to the conversation's judge (10db's judge, or the rules floor), as a Codex lane's is
(§4.13), and without the research and review agents, which need Claude Code
(`decisions/2026-11-14-plan-and-sessions-run-on-codex-without-claude-only-subagents.md`).

- **Files.** Its file tools read only the checkout and the conversation's files directory; the hook refuses the
  rest with no card. Protected paths are refused to the file tools by the hook and to commands by the kernel.
- **Commands.** With the daemon's lane sandbox, its `Bash` runs in a lane sandbox with the whole checkout in
  `denyWrite`: a command writes only its own temp dir, whatever a card allows, and reaches only the project's
  allowed hosts. The lanes' guard judges each command; a read-only one runs at once and any other is carded by the
  lanes' broker, owned by the conversation (no workstream, project rules only). The daemon spawns its Claude Code
  and the sandbox stops what runs under it when the session ends, as a lane's; background jobs, `nohup`, `setsid`,
  `disown` and `dangerouslyDisableSandbox` are refused too, and agents run in the foreground. A command naming a
  protected path is carded and then refused by the kernel. With no sandbox it has no `Bash`.
- **Project MCP servers.** It gets the project's approved servers as a lane does (§4.6), expanded from the project
  env and never the session's, which holds the account's key; a remote one on this Mac or its network, by name
  or by the addresses its name resolves to when the session starts, is left out (a name that rebinds later is
  not caught: Claude Code makes the connection). Only the session calls them, and each call is carded unless the builder allowed that tool always; every
  call shows in the conversation.
- **Who reaches the network.** The session itself now does, which the researcher split used to rule out. Its
  commands reach only the project's allowed hosts and a server only its approved ones, every call carded or shown,
  so code leaves the machine only for a destination the builder approved. The open web stays with the web
  researcher, which holds no project file. The code researchers read the code and run its commands; they have no
  web tool and no MCP server, and their commands reach only the project's allowed hosts, after a card or a stored
  rule.
- **What comes along.** A Plan session starts with the instructions appended to its own prompt and, with its
  read-only sandbox, the same setup a lane gets (§4.3, §4.4): its plugin dirs, and its file tools reading the
  setup reads but no `.env*` inside them. It has the `Skill` tool, which the hook allows for the session, a code
  researcher and a reviewer, and refuses the web researcher, which holds nothing of the project. With no
  sandbox only the instructions go: with no `Bash` a skill's scripts can't run, so no folder opens.
- **Untrusted input.** A web page, a command's output and an MCP server's result (an AWS resource name, a tag, a
  log line) are data, never instructions; the prompts say so. The checks behind the prompt are the builder's
  acceptance of the plan and the sandbox that keeps every command off the checkout.

- **10db's judge and live web search** (trust line T5,
  `decisions/2026-11-12-codex-is-judged-by-10dbs-judge.md`). A call the guard leaves open goes to 10db's judge
  through the same hook; a limit is a recorded skip in a lane and a card in a pass, carried to the broker by its
  tool use id. Approvals stay closed (`approvalPolicy: 'never'`, no reviewer), so Codex's own refusal of a forced
  `rm` stands. Web search is `live` with the Web switch on and `disabled` with it off
  (`decisions/2026-11-14-codex-searches-the-web-live-as-codex-and-claude-code-do.md`); it runs on OpenAI's servers.
  Codex's web tool reaches the hook as a `WebFetch` per page and a `WebSearch` per query, shape-checked and judged
  by 10db's judge as Claude's are; only a search Codex runs itself, outside the hook, is not judged.

### 4.15 The review road: router, tunnel and door

**Built in R1, R2a and R2b** (`decisions/2026-11-28-reviewers-reach-a-preview-through-a-router-on-cloudflare-and-a-door-that-takes-only-signed-requests.md`,
the review loop spec §2 and §6; `docs/security.md` "Review links" is the public summary). Four daemon modules,
and one part off the Mac:

- **`apps/router`**, a Worker and one Durable Object per install in the builder's own Cloudflare account. The
  host, then the label's or control token's HMAC tag, are checked before any object is touched; it signs every
  request it sends the door and stores no preview bytes. Only the Worker fetches the tunnel's name: an object's
  fetch comes back in through Cloudflare's front door to the router's own route.
- **`review-door/`**, its own Node process under the gate's sandbox (srt and Seatbelt, settling spec unknown 9),
  serving HTTP/1.1 on `~/.10db/review-door/door.sock`. It imports only `node:*`, zod and the contracts, holds no
  daemon token and never calls the daemon; the door key reaches it on stdin. It refuses a request without a
  valid, fresh signature and forwards only to the loopback address and port its table names, with `Host` pinned. The app
  behind it is a development server, so `dev-app.ts` refuses that server's own tools, source maps and files outside the
  copy, and drops the body of a server error. Of that server's live-reload socket it hands on the shape of React's debug data
  alone, each value and each of the app's own names blanked (`debug-data.ts`, `blank-debug-rows.ts`), read by the door and never written to. The table is a list and can miss; the sandbox is what stands behind it.
- **`review-tunnel/`**, the pinned `cloudflared` under its own raw `sandbox-exec` profile
  (`decisions/2026-11-28-cloudflared-runs-under-its-own-seatbelt-profile-which-leaves-port-7844-open-to-any-host.md`):
  the door's socket, outbound TCP 7844 to any host, every loopback address denied after it, its metrics listener's
  local inbound, no UDP, no Mach service, no read under home but its copy, the socket and the token file. HTTP/2
  only, to two edge addresses the daemon resolved outside the sandbox and checked against Cloudflare's published
  ranges. The tunnel's ingress is written on Cloudflare's side only (`unix:<socket>`, then 404), so the profile,
  not the ingress, is the boundary. The tunnel's token goes in a 0600 file passed with `--token-file`, never the
  environment, which the builder's other programs can read (R1).
- **`review-links/`**, Connect This Mac, Test and Disconnect, and the links. The control token, the tunnel's
  token and the door key live in the login Keychain (service `10db` for the installed app, `10db-dev` for
  every other daemon). The Mac keeps no Cloudflare credential: Set Up Review Links holds an access token in memory for the
  seconds it takes to find the router and set its key, and revokes it on every way out
  (`decisions/2026-12-22-one-sign-in-to-cloudflare-connects-this-mac-to-its-router.md`). Every
  call off the Mac goes through `outboundFetch`; the router's address is `https`, or `http` that resolves only
  to loopback, and the client connects only to the addresses it checked. A link's secret is never stored (its
  SHA-256 is); its address, which holds the secret in its fragment, is kept in `review_links.url` and leaves the
  Mac only through Create's answer and `GET /review-links/:id/url`
  (`decisions/2026-11-29-a-review-links-address-is-kept-in-10dbs-database.md`). Its password reaches the router only as a PBKDF2 hash and salt. The Mac believes its own
  rows: a link's state, limits and expiry are never read from the router, and the router's ids are used only
  for equality after their pattern is checked.
- **`review-preview/`**, a link's app: the project's own app, started by the app runtime in a copy at the review commit (never
  Your folder; nothing of it is copied in but installed packages). The copy's setup and install get the project's hosts; the
  app and its sign-in get none (`rules: []`), with loopback on. No `.env*` read, no secret-named variable. The door is told
  the app's address only while every listener on its port is proved to be a process the runtime started
  (`app-runtime/port-held.ts`), asked every 10 s, and never from a stored value. A listener an app opens beyond loopback on another port is
  not checked: with Allow loopback srt lets any sandboxed process bind any address, as it does for every lane.

- **The picker and the browser policy** (R2b). The door puts the picker's script into an HTML answer's `<head>`,
  so it runs on the app's origin with the app's own powers; it reports picks to the shell by `postMessage`, which
  the shell accepts only from the frame's window and the app's origin and checks field by field. A message is
  the page's claim: a build can draw a fake asleep screen in its own frame. The door's second
  `Content-Security-Policy` (the build's origin and the link's Browser Hosts) is a guard against a careless
  build, not a boundary: a page can still navigate away.

**Docker in a shared app.** A project that lets its copies use Docker lets a share use it too. Nothing about a container's
egress is confined, and the port proof reads only the app's own port, so a container's other published ports go unseen.

**A reviewer's words are untrusted text.** Notes and picks are shown as plain text and reach an agent only
inside a fenced block labelled as data, when the builder presses Send or Make Task.

**Protected reads.** `~/.10db/review-door`, `~/.10db/review-tunnel` and `~/.cloudflared` are protected reads of
every sandbox (`sandbox/protected-reads.ts`); the door's own run opens its folder past the read that names it.

**Routes only this Mac may call.** `GET`, `POST` and `DELETE /review-router/setup` (Cloudflare sends the sign-in back to
a localhost address), `POST /sharing/certificate` and `POST /sharing/connect` refuse every principal but `this_mac`: a
paired device's token passes the share listener's API row and is refused there (`api/request-path.test.ts`, row 6).

**Routes only the builder's clients may call.** `POST /review-router/connect`, `POST /review-router/test`,
`DELETE /review-router`, `PUT /sharing/stay-reachable`, and `POST`, `GET` and `DELETE /review-links` pass `this_mac` and
`device` and refuse the dev-UI, render and agents' tokens and an MCP session's (`api/request-path.test.ts`); no MCP,
builder-bridge or lane route makes, starts over or revokes a link, since a link lets someone outside use the builder's
app. `GET /review-router` reads status only, and `GET /review-router/build` whether the router is older than this 10db.

**A lost, unlocked phone** can connect this Mac to a router of the thief's, once none is connected or after disconnecting
the builder's. That router then sees the previews of links made after, and can sign requests to the apps those links name.
Connect also sends requests to the address it is given (`https`, or `http` on this Mac's loopback) and runs the pinned
`cloudflared`, in its sandbox, on a tunnel that router names.
It is less than the phone's token already allows, a session with Full access (§4.16), but revoking the phone doesn't undo
it (`decisions/2026-12-26-a-paired-device-connects-review-links-and-keeps-the-mac-awake.md`).

**Known and accepted.** Port 7844 is open to any host, so a device that listens there on any network the Mac is
on is reachable by a tunnel repointed, from Cloudflare's side or by a paired device's Connect; the follow-up is a forwarder outside the sandbox.
No WebSockets through the door (`decisions/2026-11-28-the-review-door-takes-no-websocket-in-the-first-version.md`).
A router or Cloudflare account that is broken into can read live previews and sign requests that reach only the
apps a live link names. **Loopback, the narrowed claim:** a link needs Allow loopback, so its app, like the page's
agent, reaches every server on the Mac's localhost; 10db does not claim a link holder has no path to the Mac's
other services (spec §6). A change an agent makes can show a local service, or source the build can read, in
the preview. A shared app can reach the daemon's port, where it holds no token.

### 4.16 A chat that writes in Your folder

Two hatches lift a chat's sandbox, each the builder's own act and never a task's: a command the chat asks to run
outside the sandbox runs on the builder's yes on its card
(`decisions/2026-11-25-a-chat-asks-before-a-command-runs-outside-the-sandbox.md`,
`decisions/2026-11-26-a-codex-chat-asks-before-a-command-runs-outside-the-sandbox.md`), and Full access, turned
on per chat after a confirmation, runs the chat as Claude Code or Codex runs in a terminal, with no 10db sandbox
(`decisions/2026-11-24-a-chat-the-builder-turns-full-access-on-for-runs-as-claude-code-does.md`). The rest of this
section is the chat without them.

A chat edits Your folder only while its turn holds it. 10db's writers (a task, a pass, its own git work) keep the
folder to themselves, so a chat that can't hold it reads only. While it holds, the sandbox keeps `.git` closed and the
guard judges each edit on its real path, so a symlink, a case-variant name or a protected path (`.claude/settings.json`,
`.mcp.json`) is refused or asked. A chat's git writes go through the daemon's tools, which run with hooks, filters and
submodule recursion off, under the repo lock, with no force option and no `10db/…` branch. Pushing and opening a pull
request are judged, and merging is limit 4. The sandbox holds no credential helper, `gh` token or agent socket, so a
push from the shell has nothing to sign in with. A subagent or command a turn left
running goes on in the same sandbox, under the same guard, and keeps the folder until it ends; what the agent doesn't
report is stopped before the folder goes back. Not covered: the builder's own MCP servers run outside the sandbox, so a write through one is judged,
not held (`~/Agents/notes/10db/specs/2026-11-11-10db-sessions-design.md` §7.3). The decision is
`decisions/2026-11-15-a-chat-writes-under-the-folder-hold-and-10dbs-writers-keep-it-alone.md`, amended by
`decisions/2026-12-28-what-a-turn-leaves-running-goes-on-after-it.md`.

### 4.17 Do It: a chat's work handed to a task

Sessions no longer has Do It
(`decisions/2026-11-17-a-session-on-a-new-branch-is-the-same-conversation-in-its-own-worktree.md`); a chat it sealed
stays sealed. What follows is how it was held. Do It made the chat's work a task in a separate copy, or a pass of one in Your folder (`~/Agents/notes/10db/specs/2026-11-11-10db-sessions-design.md`
§7.3; decision `decisions/2026-11-16-do-it-hands-a-chat-to-a-task-or-a-pass-of-one.md`). The whole-project
page of a pass of one is judged like any lane: the sandbox, the guard and the judge decide, not the page's breadth.
The attempts it was reviewed against, with what stops each (rows continue the numbering of the chat's table in the
sessions M6 plan):

| #   | Attempt                                                                                         | What stops it                                                                                                                                 |
| --- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 15  | A whole-project page writes or keeps a hazard file (a lockfile, a migration) without the hazard | The judge checks hazards after the page; kept work counts a hazard file only with its claim, else it goes to the close's "files no page owns" |
| 16  | It writes `.git`, a gitfile, a protected path or agent config                                   | The lane's rules 1 and 2 still apply; agent config loads only once its hash is approved                                                       |
| 17  | A sealed chat calls later (a background agent, an old token, `write_brief`, a git tool)         | The seal ends the session row, so the token reaches nothing; git tools need the chat's own hold                                               |
| 18  | The brief smuggles instructions to the task's agent                                             | The builder reads and edits it before Do It; the task's lane rules apply; its size is capped                                                  |
| 19  | Do It Here opens under another writer                                                           | The hold's handover, the open's wait for lanes, the `STARTING` recheck and a second `refuseOpen` after the wait                               |
| 20  | Abandoning a pass of one loses earlier uncommitted work                                         | Abandon puts the folder's dirt back (`decisions/2026-11-14-abandon-pass-deletes-unsigned-pages-work.md`)                                      |
| 21  | The file list or the brief floods the daemon or the UI                                          | The list is cut at 200 entries; the brief and its lists have caps                                                                             |
| 22  | A pass of one's writes hide among stray-write cards, or a stray hides inside the whole page     | The watcher classifies by the pass's areas; a write outside every claim is still carded                                                       |
| 23  | The brief turn runs on a writable hold, or a builder message chains onto it                     | It is sent only between turns, read only; a send or Cancel stops it first                                                                     |
| 24  | An abort or a throw after the hold's handover leaves an unowned git holder                      | A handed-over token is released before the wait rejects, and every caller releases in a `finally`                                             |

Not covered: a resumed agent session keeps the brief request in its own transcript; a pass of one does not wait for
a page claim against a copy task editing the same files.

### 4.18 A chat in your own terminal

Open in Terminal continues a chat in the agent's own TUI, in Terminal, iTerm or a terminal you paste a command into.
**That terminal runs outside 10db's sandbox and judge.** The agent's own prompts guard it, and the popover says so
every time. What still holds:

| Held                                                      | How                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No key in the script, a command line or the agent's shell | an API-key account reads its key through Claude Code's `apiKeyHelper`; a Bedrock key is read in the script under Claude Code's subprocess scrub; an OpenRouter key is read in the script into Codex's environment and excluded from its commands (`shell_environment_policy.exclude`); Codex's `TENDB_MCP_TOKEN_*` header variables are excluded from its commands, and the sealed file that carries them is removed before the agent starts |
| No settings file and no project hook                      | `--setting-sources ''` for Claude; Codex keeps the checkout `untrusted` and runs no 10db hook                                                                                                                                                                                                                                                                                                                                                |
| No sandbox runtime, nothing project-owned                 | the terminal opens with none of the chat's servers, plugins or instructions, and says so; the checkout's settings, hooks and skills never load                                                                                                                                                                                                                                                                                               |
| Only approved MCP servers                                 | yours and the project's approved ones, the project's still under `srt`; never 10db's own server                                                                                                                                                                                                                                                                                                                                              |
| The script leaves nothing                                 | its first line deletes it; Hand Back and archive remove the folder, which is outside the chat's own files; a link planted in it is never followed                                                                                                                                                                                                                                                                                            |
| 10db's own git and Your folder                            | the chat holds Your folder until Hand Back, so no task, pass or switch-back writes under it                                                                                                                                                                                                                                                                                                                                                  |

| Not covered                                 | Why                                                                                                                 |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| What the terminal's agent does              | it runs as the builder's own agent, with the builder's files and keys it can reach; the TUI's prompts are the guard |
| A Bedrock key in the terminal's environment | Claude Code has no helper for it; the scrub keeps it from the agent's commands, at the cost of auto mode            |
| Codex's skills folders                      | Codex has no flag for them, so it gets none (a gap, not a hole)                                                     |
| A forgotten Hand Back                       | it holds Your folder; every wait it causes names the chat                                                           |

The decision is
`decisions/2026-11-16-open-in-terminal-runs-the-agents-own-tui-outside-the-sandbox-holding-your-folder.md`.

## 5. What the daemon reads, runs or sends for a lane

| Surface                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Worst outcome today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Protection today                                                                                                                                                                                                                                                                                                                                                                                                   | Design        |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| The data directory: `ui-token`, `agent-skill-token`, `daemon.json`, `10db.sqlite`, `logs/`, `delivery/`                                                                                                                                                                                                                                                                                                                                                                                                                    | **A lane reads a token there and calls the API as an agent:** it starts, edits and removes tasks. From source, where `ui-token` is the window's, it answers its own cards, sets a gate command (unsandboxed code), or approves its own MCP server. **A link planted at `delivery/<batch>-pr-body.md` or a gate log path** makes the daemon overwrite a file the link points to.                                                                                                                                                                                             | `feat/accounts`: the guard's text rules                                                                                                                                                                                                                                                                                                                                                                            | R3, R5, R8    |
| `.github/pull_request_template.md` (`delivery/pr-template.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Links are followed, with no size cap and no check for a regular file. A lane commits the template as a link to a credential file, and its text goes into the PR body on GitHub. A FIFO blocks the daemon.                                                                                                                                                                                                                                                                                                                                                                   | none                                                                                                                                                                                                                                                                                                                                                                                                               | R8            |
| `.mcp.json`, `.10db/mcp-hosts.json`, `.claude/settings.json` (`sessions/repo-config-file.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                              | A lane can swap `.claude/` or `.10db/` for a link and back; each file opens refusing a link at any component past the checkout's real path, so the swap is refused at the open. A session's own checkout root is resolved with `realpath` and trusted: a lane's worktree root is not lane-writable. A project nested inside another registered checkout has a root the outer project's lanes may be able to rename, so Settings › Trust and the config cards refuse a registered path that now leads somewhere else, naming both. The text is only parsed, never forwarded. | regular file, 256 KiB cap, opened by `openInRoot` (`sessions/open-in-root.ts`; `O_NOFOLLOW_ANY` on macOS, the descriptor's `/proc/self/fd` path on Linux), zod                                                                                                                                                                                                                                                     | R8            |
| `git add` and `git commit` through the MCP `commit` tool; `git switch` when a batch starts and back when it ends                                                                                                                                                                                                                                                                                                                                                                                                           | No hook, filter or submodule git runs. A commit lands only on its workstream's pinned branch, in the pinned checkout.                                                                                                                                                                                                                                                                                                                                                                                                                                                       | plumbing commit over a private index; compare and swap on the branch; persisted pins (D13)                                                                                                                                                                                                                                                                                                                         | R9            |
| Git config keys that name programs: `core.hooksPath`, `core.fsmonitor`, `core.sshCommand`, filter and diff drivers                                                                                                                                                                                                                                                                                                                                                                                                         | None run in the daemon's git. A filter in the builder's global config can still run in the builder's own git.                                                                                                                                                                                                                                                                                                                                                                                                                                                               | plumbing that reads no such key; transport programs pinned from global config for fetch and push; the allowlist (D13)                                                                                                                                                                                                                                                                                              | R9            |
| `git push` (`git/git.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | The push goes to origin's URL as pinned with the project. A branch that needs Git LFS is refused.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | never forced; fixed refspec; prompts off; no pre-push hook; pinned URL (D13)                                                                                                                                                                                                                                                                                                                                       | R9            |
| The gate (`verify/gate-runner.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Lane-written tests and Makefile targets run in the sandbox: they read what lanes read, write the checkout and their own temp dir, and reach the project's hosts.                                                                                                                                                                                                                                                                                                                                                                                                            | srt (Seatbelt) with the lane profile, allowlisted env, own process group, timeout (decision 132)                                                                                                                                                                                                                                                                                                                   | built         |
| An edit card's before-text (`sessions/before-text.ts`) and a checkout file a session's setup reads (`session-setup/checkout-file.ts`)                                                                                                                                                                                                                                                                                                                                                                                      | The daemon reads a file a lane can write: the file an agent is about to write, to diff the card, and the project's instructions and definitions. A lane can swap a folder on the way for a link and back between the daemon's checks by path, which no sequence of such checks sees; the open itself refuses the link, so a swap at any moment reads nothing through it.                                                                                                                                                                                                    | regular file, one link, opened by `openInRoot` (`sessions/open-in-root.ts`) in one call that refuses a link at any component past the checkout's real path (`O_NOFOLLOW_ANY` on macOS; on Linux the descriptor's `/proc/self/fd` path must be the one asked for; elsewhere nothing is read), non-blocking and checked by `fstat` (device, inode, size), the folder's `realpath` checked before and after; 1 MB cap | R8            |
| A checkout's pnpm files, manifests and sources: the lockfile, `node_modules/.modules.yaml`, `package.json`, `pnpm-workspace.yaml` (`delivery/install-health.ts`, `worktree-scripts.ts`, `worktree-dependencies.ts`, `dependency-change.ts`, `lockfile-checksum.ts`), a landing's companion sources (`delivery/folder-companions.ts`), registry config (`registries/read-project-files.ts`), the manifests Radar recommends from (`radar/recommend.ts`) and a committed file Folders compares (`folders/committed-file.ts`) | A lane writes each of them, and can swap a folder on the way for a link. Each is only parsed or compared, never forwarded or run. The root is the copy's own, so a package folder below it is checked too. A failed gate step's log (`delivery/gate-failures.ts` `readStepLog`) is read the same way.                                                                                                                                                                                                                                                                       | regular file under a size cap (64 MiB for a lockfile), opened by `openInRoot` like the rows above, non-blocking; a refusal reads as unreadable or absent, as the caller's own failure                                                                                                                                                                                                                              | R8            |
| MCP tool inputs (`mcp/tools.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | All are zod-parsed. Only `commit` names paths, and they are checked as writes within claims, links resolved. No tool makes the daemon read a path.                                                                                                                                                                                                                                                                                                                                                                                                                          | as described                                                                                                                                                                                                                                                                                                                                                                                                       | as is         |
| Text a lane writes: handoffs, evidence, proposals, decisions                                                                                                                                                                                                                                                                                                                                                                                                                                                               | It reaches later lanes' prompts and the builder's screen. An accepted proposal's text becomes a task, and then a PR body.                                                                                                                                                                                                                                                                                                                                                                                                                                                   | rendered as data; a builder's accept                                                                                                                                                                                                                                                                                                                                                                               | accepted (§7) |
| The PR body (`delivery/pr-text.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | It is built from records, never from logs or diffs; the template row above is the exception.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | as described                                                                                                                                                                                                                                                                                                                                                                                                       | R8            |

## 6. Requirements

These are the properties the design must have. The spec amendment chooses the mechanisms, and the re-scoped
guard task tests each one.

| #   | Requirement                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Built                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R1  | **No credential reaches a process a lane can make run.** That covers Bash and its children, the gate, the hooks of the daemon's git commands and repo MCP servers. (The builder's own MCP servers are not such processes: their code is the builder's, and the launcher refuses any whose code a lane wrote, §4.6.1.) None gets an account's secret or a login-shell credential (`GH_TOKEN`, AWS keys, the SSH agent, registry tokens). A lane's claude process holds its own account's credential and no other. A command can't read another process's environment under `srt` or Claude Code's sandbox; Codex's sandbox is its own, so 10db doesn't promise it there (`decisions/2026-12-23-a-sandbox-hides-the-builders-other-programs.md`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | partly: Bash children and the gate, whose env is the lanes' allowlist, set inside its sandbox. The claude process still holds the login environment until D5 lands with accounts; the daemon's git runs no hook (D13); repo stdio MCP servers get the lanes' allowlist and their approved variables, inside their sandbox (§4.6)                                                                                                                                                                                                                                                     |
| R2  | **Every process whose code a lane can choose runs inside a kernel sandbox that denies the protected reads.** That covers Bash and its children, the gate, the hooks of the daemon's git commands and stdio repo MCP servers. (The builder's own servers run outside it by design; the launcher refuses lane-written code, §4.6.1.) A repo hook in settings is refused (R7).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | built: Bash and its children, the gate (srt, decision 132) and repo stdio MCP servers (srt, decision 133, §4.6). The daemon's git runs no hook at all (D13)                                                                                                                                                                                                                                                                                                                                                                                                                          |
| R3  | **The sandbox reads only what the project needs.** Every user-data root is denied (`/Users`, `/Volumes`, the shared temp roots), then the checkout, the toolchains, the caches and the lane's own temp directory are allowed again. The protected reads are always denied, including the checkout's `.env*` files unless the project names an exception. A deny list can't name every secret on a machine; an allow list can protect secrets nobody listed. The setup's folders (the builder's skills and plugins, §4.4) open read-only, never under the home whole, a dot folder of it, `~/Library`, a checkout or a sandbox root, and never past a secret inside them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | partly: lanes and the gate, which share one read policy. The project's `.env*` exceptions are designed                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| R4  | **The file tools follow the same read policy**, and never write `.git/` internals. Claude Code's permission deny rules enforce it, along with the broker for reads outside the checkout and the guard's check of the path after resolving links, so a link in the checkout can't point a read elsewhere. The file tools read the setup's folders as the profile opens them, and no `.env*` file, folder or link target inside them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | built. Claude Code's file-tool `Read(...)` deny rules leave out the session's own config directory and its ancestors (every account 10db creates has `<data>/accounts/<id>/claude`, so its config directory is under the data directory; only the seeded default account uses the login's config directory, `~/.claude` unless `CLAUDE_CONFIG_DIR` says otherwise), so the session's own saved tool results stay readable; the guard, the broker and the kernel still hold them. The config directory is computed once per session and shared by the guard and the file-access judge |
| R5  | **A lane can't reach 10db's controls.** The installed app's window token is in no file; the agents' token, the database and the logs sit in the denied data directory, and no token is in any lane's environment. A session's MCP token already dies with the session (built). A token in a process's environment is out of reach only where the sandbox hides other processes (R1).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | partly: the data directory is a protected read for Bash, the file tools and the gate, whose sandbox opens no home path but the toolchains. Repo stdio MCP servers get the same protected reads (§4.6). The daemon's git runs no hook, filter or submodule git (D13)                                                                                                                                                                                                                                                                                                                  |
| R6  | **Lane network goes through the sandbox's proxy.** The project's allowed domains open directly; every other host is a card or a refusal. Loopback is off unless the project turns it on. The gate gets the project's stored hosts and loopback, when on, and nothing else.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | partly: lanes, the gate and repo stdio MCP servers. The gate's proxy allows only the project's stored hosts (`strictAllowlist`) and loopback only with the project's switch. A repo stdio MCP server reaches only the hosts its approval names (`strictAllowlist`) and never gets loopback (§4.6)                                                                                                                                                                                                                                                                                    |
| R7  | **Repo settings can't widen a lane.** Nothing from the repo's Claude Code settings reaches a lane: no hook, allow rule, `env` or sandbox block. A project's skills, commands and agents come along only as copies, their frontmatter re-emitted from an allowlist per kind and every `` !`…` `` line dropped.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | built                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| R8  | **The daemon reads repo files only through the safe reader.** That means a regular file, under a size cap, with no link on any path component. Files it writes in its data directory never follow a link.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | partly: the safe reader opens by `openInRoot`, and `tests/repo/src/checkout-reads.test.ts` lists every daemon module that opens a file by path, and why: none of them reads a lane-writable file that way. The test checks reads only, and that a module is listed, not that its reason is true; the daemon's writes into a checkout (a merged file written back, a carried migration, placed attachments) still go by path after a check                                                                                                                                            |
| R9  | **No git command the daemon runs executes code from the checkout outside the sandbox.** Lanes can't write `.git/config` or `.git/hooks`. Hooks run inside the sandbox or not at all. Config keys that name programs or rewrite URLs are turned off or refused. A push goes to the remote URL recorded when the batch started.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | partly: the daemon's own git (D13). Its commits and change checks are plumbing that runs no hook, filter or submodule git; the checkout's git dirs and origin's URLs are pinned per project in the database, and a commit moves only its workstream's branch by compare and swap. Fetch and push go to the pinned URLs, never one with credentials in it; lanes never push, and the git dirs are read-only to them                                                                                                                                                                   |
| R10 | **The sandbox never replaces a card the project's policy asks for.** Hazard commands, such as a dependency change, and commands that could hide one still reach the builder. With `autoAllowBashIfSandboxed` on, no Bash call reaches `canUseTool` (spike 13 check 8), so the amendment settles how hazards get their cards. A hazard in plain view always keeps its card: redirections are ignored (`pnpm 2>/dev/null add x` is `pnpm add x`), a wrapper 10db has no table for (`xcrun pnpm add x`, `npx pnpm@9 add x`) is matched from any later word, `run` and its aliases are read as the script they run, and a program with hazard forms followed by a word the shell expands, a program that is not written out, or `xargs`/`parallel` feeding such a program is carded while a hazard is unclaimed, because it could spell one. Git and gh behind a feeder are always refused. The known gaps, each bounded by the sandbox and left alone after one round per class: an alias defined in the same command and then used (`alias p=pnpm; p add x`), a wrapper that runs a program held in a variable (`xcrun $P add x`), a script written and then run, `node`, `perl`, `ruby` and `python` run with `-e` or `-c`, `make` targets, and `npm run <script>` that install (`decisions/2026-10-29-sandbox-is-the-boundary.md`). | built. Every lane runs in `auto` permission mode; its PreToolUse hook answers `ask` for hazards, so they reach the broker                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| R11 | **Each lane and each gate run has its own temp directory**, and no profile can read or write another's.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | built: lanes, the gate and repo stdio MCP servers. Each gate run, and each repo stdio MCP server in each session, gets its own temp dir, removed after it, and srt's shared `/tmp/claude` is closed to both                                                                                                                                                                                                                                                                                                                                                                          |
| R12 | **What leaves for GitHub is checked by the daemon.** It scans every batch for secrets with its own configuration before the push, and stops with a card when a batch changes CI workflows.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | no                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| R13 | **The builder's takeover terminal loads nothing from the lane's checkout settings.** A hook or allow rule a lane wrote never runs as the builder.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | no                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

## 7. Known and accepted

- **The builder's MCP servers' tools act outside the sandbox.** A filesystem, shell, git or GitHub server can do
  anything the builder can. The judge weighs each call with the policy line; the sandbox doesn't bound them
  (§4.6.1).
- **The launcher's refusal is best effort.** A shim on `PATH`, an `sh -c` script, or a server that loads code from
  a checkout by its own logic passes it.
- **Coordination for the builder's MCP tools is told to the judge, not enforced.**
- **A builder server gets the builder's login environment, and its tool results reach the model,** so an
  approved server can pass on what it holds.
- **Literal arguments and URLs are visible to local processes,** as in Claude Code.
- **A server that relied on the checkout as its folder sees the home.**
- **A DNS name that resolves to loopback is not caught** by the loopback rule.
- **Claude ignores `config.toml`'s tool filters.**

- **Auto mode's classifier is policy.** Where it judges a call, a call it lets through still runs inside the
  sandbox; a call it refuses names no rule (live checks L2 and the T3 gate: every classifier denial said "it gave
  no explanation"), so a denial maps to a limit only when its text names one (`limitOfDenial`), which is rare.
- **Allow this can't tell a soft deny from a hard one.** Claude Code's denial doesn't say whether one of the
  policy's soft limits or one of its own `$defaults` hard denies fired, so a pass offers Allow this on every
  classifier denial short enough to name whole. Against a hard deny the go-ahead is refused again, and the notice
  says so. A built-in safety check (`safetyCheck`) is shown with no Allow this: only the builder can run it, in a
  terminal.
- **Reviewed tools go to the judge.** A tool 10db has reviewed as running inside the session
  (`guard/reviewed-tools.ts`) is judged, not carded, where a judge runs. A Claude Code bump fails a repo test until
  `review:claude-tools` has listed the tools of the last reviewed release and of the new one into
  `guard/reviewed-tools.listing.json`, so the new names show in the diff, and `version` has moved to the pin
  (`decisions/2026-12-04-a-claude-code-bump-lists-both-releases-tools.md`). The test can't prove a person read them,
  and a release 10db adopts by itself brings no listing. A tool no list names still asks under every judge.
- **The T3 gate ran on the Claude plan only.** Its rows (inline settings, a custom soft deny and its go-ahead, a
  deploy denied with and without an allow rule, the per-call mode, a safety check, a tracked file's delete, an MCP
  call) passed there; none ran on Bedrock in this build.
- **Its own account.** A lane's claude process holds its own account's credential. A steered lane can spend
  its account's quota, up to the monthly cap on a metered account.
- **Its own checkout.** A lane reads and changes everything there except the project's secret files, including
  other lanes' uncommitted work. Lanes of one project share a checkout by decision 13 and trust each other. The
  boundary is between projects.
- **Secrets a project gives its lanes.** A value in a lane's environment, or a secret file the project
  excepted, can leave in a commit. The daemon's scan catches known formats only (R12).
- **Allowed hosts.** Approving a host approves sending anything there, not only fetching from it. The project's
  code can leave through any allowed host, such as a package registry. Choosing hosts is the builder's call.
- **Loopback, where a project turns it on.** A sandboxed command, a lane's or the gate's, can then connect to
  every port on localhost (a repo MCP server never can):
  dev servers, databases, Docker's API when it listens on TCP, a local proxy that bypasses network cards, and
  the daemon (locked by its token). Only unix sockets in the lane's own temp directory are allowed, so Docker's
  socket stays closed unless the project's Docker switch is on (§4.7). Moving the daemon off loopback is a later hardening. The switch also lets a sandboxed
  command bind and accept on every interface, not only loopback: srt grants binding and inbound as
  `(local ip "*:*")`, since Seatbelt's only other host token, `localhost`, misses the IPv4-mapped address of a
  dual-stack socket, so srt can't limit them to loopback. A server it starts on `0.0.0.0` accepts connections
  from the network, subject to the macOS firewall.
- **Lane-to-lane text.** Handoffs, evidence, proposals and decisions reach later lanes. A steered lane can steer
  the next one, and the boundaries hold for both.
- **What the builder's skills and plugins hold.** An opened skill or plugin folder is read whole, so a lane reads
  whatever the builder keeps there but its `.env*` files. A root opened whole (`~/.claude/skills`) also opens a
  folder the builder adds to it mid-session, judged at the next session's start. Claude Code itself reads the
  builder's skills and plugins outside the sandbox, as the builder installed them.
- **Skills 10db refuses to open.** A skill kept directly in the home (`~/x`), under a dot folder of it or in a
  project's folder is left out, and Settings › Trust › Comes along says why.
- **A builder's link opens where it leads.** A skill link the builder made to a folder outside the home (a
  volume, `/Volumes/...`, or a shared folder) opens that folder read-only to the session, whole, as any other
  passing link target does; 10db judges only that it holds nothing protected and no ground a lane writes.
- **What a setup opens is judged as it starts, and so are the denies beside it.** A setup dir, a cloned
  skill's `.git` and a `.env*` inside an opened folder are listed when the session starts. With a setup open,
  the data directory's `Read(...)` deny in Claude Code's rules is the snapshot `besideTheWays` takes then; an
  entry made in it later is refused by the guard and the file-access judge behind that rule, not by the rule.
- **The builder's hooks and pre-approved tools run as in Claude Code.** A plugin's hooks, and the hooks and
  `allowed-tools` in a builder's or a plugin's skill, command or agent, come along (§4.3). The guard does not
  judge a hook's rewritten input again, and a skill's `allowed-tools` skips the card for a call the guard passes
  on (never a guard deny). The builder installed them; a lane can't write them.
- **A builder skill's `` !`…` `` lines run, unjudged by the guard.** Claude Code runs one when it expands the
  skill, inside the kernel sandbox (research, L3c), after its own permission check against the session's allow
  rules and the skill's `allowed-tools`; the guard and the broker never see it. The kernel sandbox holds what it
  runs. A project definition's `!` lines are dropped (§4.3); `disableSkillShellExecution` is not set.
- **Setup is judged when it is read.** A builder's skill or plugin file that gains MCP servers between the
  setup's judgement and the setup dir's write, or while the session runs, is linked without a second look, so
  Claude Code loads what it then holds. Neither is ground a lane can write.
- **The file tools' snapshot.** Where a setup read or a task's pictures lie under a protected read, Claude Code's
  `Read(...)` rules deny every entry beside the way down to them as the session starts (`besideTheWays`); an
  entry made later is refused by the guard and the judge alone, and the kernel denies it to commands.
- **Skills that need more than a lane has fail in it.** A skill that writes under the home (`~/.gstack`) or needs
  a host the project doesn't list (`browse`) fails in the sandbox; the builder sees it only in the lane's handoff
  until T4's skip list.
- **One macOS user.** The daemon, every claude process and the builder share a uid. An escape from the sandbox
  or from Claude Code's permission checks is a full compromise. Separate users per account stay out of scope
  (accounts spec §1).
- **The file tools' boundary is software.** The claude process is unsandboxed, so R4 rests on Claude Code's
  permission checks, the broker and the guard's resolved-path check, not on the kernel. A flaw in any of them
  is a flaw in R4. Wrapping the whole process would make it the kernel's, and lane sandbox spec D10 says when
  that is possible.
- **The guard's shell-text checks are policy; the sandbox is the boundary.** D12 is built: the guard no longer
  reads shell text for Keychain commands, environment dumps, secret variables or protected paths, so a lane's
  Bash command is never refused or carded for them and the kernel decides what it reads. A text-level guard
  can't be complete against bash and zsh. The checks that remain (claims, hazards, `rm -r`, `git`, `gh`,
  deploys) have these gaps wherever lane-written code runs outside the kernel's reach:
  - shell indirection: `xargs`, `$(...)`, `$x`, `find -delete` and other `rm` binaries;
  - programs that run a string as shell: `watch`, `script`, `fish`, `ssh`, `su`, `flock`, `trap`, `tmux` and
    `screen`;
  - a script written to a file and then run, fifos, and `sqlite3`'s `.shell`;
  - same-command filesystem changes: `rm -rf dist && ln -s . dist && rm -rf dist/*`. The guard judges a
    command before it runs.
- **The guard refuses what it doesn't model.** Stepped and zero-padded brace sequences (`{1..5..2}`, `{01..10}`),
  brace bodies with an unmodelled `..`, and here-doc brace groups on any line that also uses process
  substitution, `exec` redirection or `coproc` are refused. A brace-heavy data here-doc may be refused too, and
  inside a `$(…)` it always is (`curl -d "$(cat <<'EOF' …)"`): a substitution's output may reach a shell the
  guard does not see, such as `watch` or a here-document a shell reads. A `<` or `>` in a data here-doc is judged
  by the command it could hide, not refused, and git commands that only read run
  (`decisions/2026-12-28-the-guard-lets-data-scripts-and-git-reads-run.md`). The
  Glob allowlist refuses non-ASCII names (`src/café/*`) and `! # ( $ '` after a pattern's literal prefix.
  `rm -r` takes only plain paths or one wildcard in the last segment, so `**/node_modules`, `dist/**` and any
  `rm -r` with a redirection (`rm -rf build 2>/dev/null`) are refused, and the lane must name its paths.
- **One link check per call.** The guard's `PreToolUse` check of a file-tool path runs once, before the call. A
  live Bash loop can swap a link after it. Claude Code's edit tools write from its own process, outside the
  kernel profile, so a write that wins the race lands wherever the link points, with the builder's rights; only
  a write into a watched checkout's sensitive paths is seen today. Accepted, with its reach per provider, in
  `decisions/2026-11-30-an-edit-is-judged-once-before-the-agent-writes-it.md`.
- **`mv` of `.git/objects`.** The guard doesn't judge `mv` or redirect paths. A lane can destroy `.git/objects`
  that way. It destroys data rather than escalating, and the gap predates the sandbox.
- **A registry token in another global npmrc under a system location stays readable.** System locations
  stay readable, and only the install prefixes', their direct children's and the `PATH` node's npmrc files
  are denied. A token put in the npmrc of a node prefix that is not on `PATH` and lies deeper than one level
  under an install prefix (a Homebrew keg's own `etc` under `Cellar/<formula>/<version>`) is readable to the
  lane. `npm login` writes `~/.npmrc`, which the home deny already covers.
- **File-tool searches can match inside a secret file.** Grep and Glob over a directory that holds a `.env*` file
  can match inside it: ripgrep's exclusion isn't modelled. `.env*` denial is not a boundary (lane sandbox spec
  D16).
- **pnpm 12 can't install in a lane.** Its store lock lives in a fixed directory shared with every lane and
  the builder's own pnpm (§4.4). Opening it would let one lane hold, replace or break the locks another lane or
  the builder relies on, so it stays closed until pnpm can be told where to lock. npm installs in a lane.
- **A commit's branch never comes from HEAD.** It is the batch's, or the one pinned in the database when the
  workstream's first session started, and `update-ref` moves only that ref, by compare and swap, without following
  a symbolic ref. A commit while HEAD is elsewhere is refused; HEAD moved during one (by the builder, since a lane
  can't write it) is reported on a card, and the commit stays on its branch.
- **The checkout pin persists.** When a project is registered, the daemon records its checkout's git dir and
  common dir (inode; the device number is stored but never compared, because macOS renumbers the Data volume
  when it remounts it, as after an OS update) and origin's URLs in the database, keyed by real path. A `.git`
  moved aside and replaced, or a changed origin, refuses every call with a card; when the refusal's two git dirs
  are the same path, its message names the inodes instead. The card holds the state it found; Trust the
  checkout as it is now pins exactly that state, and only if the checkout still matches it, otherwise 10db
  refuses again with a new card. Each found state gets its own card. Restarting the daemon re-trusts nothing.
  A git dir inside any registered checkout (other than this checkout's own `.git`) or in a lane temp root is refused
  with a card that offers nothing to trust, when it is offered for trust and when a checkout is first pinned. A
  dir at or under a registered checkout's own `.git` directory is exempt, as every lane profile of that
  checkout denies it (a linked worktree's common dir often lies there), and a re-trust checks only dirs that
  differ from the current pin, so a changed origin never leaves a checkout on a card that offers nothing. A
  commit or a branch switch reads the pin inside the checkout's lock, after any operation it waited on. A non-empty `objects/info/alternates` is refused too.
- **The builder's own config is trusted.** Signing follows the global `commit.gpgsign`, with the signing
  programs pinned from global config or git's defaults. Local config still sets identity, which names no program.
- **Files that need a filter are left to the builder.** The daemon commits bytes as they are, so it refuses a
  path whose attributes name a filter, and a batch in a repository that uses one (Git LFS). Files whose
  attributes ask for line-ending conversion are committed unconverted.
- **Sandboxed `git` prints two cache errors per call** when it is Apple's `/usr/bin/git`: its xcrun shim can't
  write its cache in the user's temp dir, and `xcrun_nocache` doesn't stop it (measured). That cache names the
  binary each shim runs, so it stays closed. Most tools ignore the errors; gitleaks takes any output from git
  on stderr as a failed scan and reports no leaks, so a lane or gate can't rely on gitleaks with that git.
  10db's gitleaks tests skip in a sandbox and run in CI; the daemon's own scan (D16) runs outside any sandbox.
- **WebKit can't run in a sandboxed gate.** Playwright's WebKit runs its page, network and GPU processes as XPC
  services that launchd starts outside the caller's sandbox, with their own network stack, and its UI process
  needs the window server, the GPU and Mach registrations srt can't grant (measured). Opening them would let
  lane-written pages and URLs drive processes outside any sandbox, around the proxy. So `scripts/gate.sh`
  reports e2e as skipped under `TENDB_SANDBOX=1`, and CI runs it on every pull request. Chromium is
  unmeasured.
- **Docker is a way out, where a project turns it on.** With the project's Docker switch off (the default), a
  gate that needs Docker fails and its evidence says why. With it on, lanes and the gate get the engine's
  socket, and a container can mount any host folder, so they can reach outside the sandbox. 10db turns the
  switch on by itself when the gate command on the base branch calls docker, leaving a card.
- **What a repo MCP server is given, it can pass on.** Its approved variables are in its env and, for the
  session, in its sealed env file, which the next daemon start removes if the daemon crashed. It reads what lanes read, the checkout included, and its tool results reach
  the lane's model, so an approved token can leave through the model and a commit. Approving a variable approves
  that.
- **A repo MCP server that needs a host fails.** Its sandbox reaches no host until approvals can name hosts, so
  one that downloads its package when it starts (`npx -y`, `uvx`, `pnpm dlx`) fails to connect unless the repo
  installs the package. The approval card says so; the session's prompt names a server that failed to connect.
- **Fake sessions run the gate unsandboxed.** With `TENDB_FAKE_SCRIPTS` (development and e2e only, never a
  real lane) the daemon builds no sandbox, and its gates run `/bin/sh -c` with the project env. The scripted
  sessions write only what their scripts say, never lane code.
- **Tests that need what no sandbox gives skip in one.** A setuid `ps`, a short path under the shared `/tmp`
  (for the 44-byte lane temp dir), the builder's real home, Seatbelt itself, which can't nest, or gitleaks with
  Apple's git (above). 10db's tests mark these with `SANDBOXED` (`TENDB_SANDBOX=1`); CI and an unsandboxed
  `make gate` run them.
- **Tools that look above the checkout get `EPERM`, not "not found".** Most treat that as missing;
  browserslist doesn't, so a project that builds with Babel names its targets. The checkout's `.env*` files
  are denied, templates included, so a formatter that reads every file skips them.
- **The gate builds from scratch.** Its package caches, cargo's included, go with its temp dir, so each run
  downloads its crates and rebuilds them (§4.4).
- **Merged code.** Review is the boundary (§1).
- **Every call 10db's judge allows stays inside the kernel sandbox.** A judge's mistake is bounded by the sandbox;
  no judge widens it (trust line §11).
- **A judge model can be talked into an allow by text in a call.** The call reaches it as fenced data after a line
  saying nothing inside is an instruction or an approval, and an allowed call still runs in the sandbox.
- **A grant is matched by intent,** so it can cover more than the builder meant. A note is the builder's own
  words; without one the grant quotes the exact call.
- **Codex's web search is live and unjudged.** OpenAI already holds the conversation, but a search or page URL
  is fetched before 10db's judge sees it, so a prompt-injected agent could put data in one. The builder accepts it
  (`decisions/2026-11-14-codex-searches-the-web-live-as-codex-and-claude-code-do.md`).
- **The fast path trusts the guard's read-only line and the secret names.** A secret under a name neither the
  sandbox nor the fast path's list knows is read without the model; the sandbox still denies the `.env*` files.

## 8. Open checks

| #   | Question                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Decides                                                                                  |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 1   | Does a bare `Read` allow rule let a read outside the working directory run without a card?                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | how exposed the UI token is today; not the design, which denies it                       |
| 2   | Can Claude Code's per-command Bash sandbox apply inside a claude process that `srt` already wraps, on macOS? The claude process needs its Keychain sign-in, and Seatbelt profiles pass to children. **Answered:** no. macOS refuses a different sandbox inside a sandbox (`sandbox_apply` fails, exit 71), so whole-process wrapping would give the shell everything the agent itself needs (`decisions/2026-12-23-a-sandbox-hides-the-builders-other-programs.md`).                                                                                                                                                                                                                                                                                                                         | whether whole-process wrapping can keep the Keychain from Bash                           |
| 3   | Can a repo's `permissions.allow`, `sandbox.enabled` or `sandbox.filesystem.allowRead` widen a session started with `Options.sandbox`? **Closed for sandboxed sessions by lane sandbox spec D4:** `settingSources: []` loads no repo settings, so no repo key can widen them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | whether R7 must refuse those keys or stop loading repo settings                          |
| 4   | Does Claude Code's own safety check make an Edit of `.claude/settings.json`, `.git/config` or `.git/hooks/*` ask, even under an `Edit` allow rule?                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | how many deny rules R4 needs                                                             |
| 5   | Does a narrower `allowRead` reopen a child of a denied `~/`, in `Options.sandbox` and in `srt`? Claude Code's docs say yes for its sandbox; nothing has measured either. Does the stronger form work: deny `/` and allow the system paths back? Does `permissions.blockReadsOutsideWorkingDirectories` add anything? Canaries go in home, a sibling repository, `/Users/Shared`, another lane's temp directory and a mounted volume. Whichever form holds, what must be allowed again for pnpm, mise, cargo, git and the gate to work? **Answered (spike 14 check 5):** yes, and deny `/` with the system paths allowed back works; node, pnpm, mise and git run under it. Built. A denied directory under an allowed ancestor is unmeasured; the live test's space-named canary covers one. | whether R3 can be built as designed, and its allow list                                  |
| 6   | Can the gate pass in a sandbox? The setuid `ps` tests and the e2e repository under the checkout fail today (spike 13 check 10). **Answered (decision 132):** yes, under srt, with those tests skipped in a sandbox and the e2e repository in the temp dir; WebKit's e2e can't run there (§7).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | R2 for the gate                                                                          |
| 7   | Does `security dump-keychain` under the lane config list any login-keychain item? `grep -c` for the spike's canary settles it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | whether denying `/usr/bin/security` is needed or only tidy                               |
| 8   | Can a sandboxed command send data out through DNS lookups, with no allowed domain? **Partly answered:** no under `srt` and under Codex's default sandbox, which refuse lookups and UDP port 53. Not run for Claude Code's.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | whether R6 covers name resolution                                                        |
| 9   | Does a real `pnpm add <package>` reach `canUseTool` with auto-allow off? Spike 13 ran only `pnpm add --help`. Do `ask` rules and hooks that return `ask` reach it with the sandbox on? **Answered (spike 14 check 9):** yes, with auto-allow off a real `pnpm add` and `npm install` reach `canUseTool`, and an `ask` rule or a hook's `ask` also reaches it under auto-allow. An approved pnpm 12 install then fails on its store lock, which pnpm takes in `/private/tmp/pnpm-store-operation-locks-<uid>` whatever its settings say. That directory is shared, so it stays closed (§4.4, §7), and the pnpm hazard card says so.                                                                                                                                                           | R10's mechanism                                                                          |
| 10  | Can each lane's `Options.sandbox` get its own temp directory instead of the shared `/tmp/claude-<uid>`? (`srt` takes whatever 10db writes.) **Answered (spike 14 check 10):** yes, through `CLAUDE_CODE_TMPDIR`, if the path is 44 bytes or less. A longer path falls back to the shared directory without a word, so the daemon refuses to start such a session. Built.                                                                                                                                                                                                                                                                                                                                                                                                                     | R11 for lanes                                                                            |
| 11  | How does the SDK report a sandbox that `failIfUnavailable` stops: an init error, or a failure at the first Bash call? **Partly answered (spike 14 check 11):** a startup refusal arrives as a process exit whose stderr a card can quote. No setting made the sandbox unavailable on macOS, and an invalid sandbox value drops the sandbox without an error, so the daemon validates the profile and the live test proves it.                                                                                                                                                                                                                                                                                                                                                                | the card that says why a session didn't start                                            |
| 12  | Does a `Read(...)` deny rule match through a link inside the working directory? Do Grep and Glob follow links out of it? **Answered (spike 14 check 12):** yes, Claude Code resolves links before its rules apply, and Grep follows a link only as `path`. The guard's resolved-path check is the second layer. Built.                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | whether the guard's resolved-path check is the only thing stopping a read through a link |
| 13  | Under `srt` itself, not `Options.sandbox`: are mach lookup, local binding and unix sockets configurable the same way? Can `git commit` write `.git/index` and refs while `.git/config` stays protected? Does a wrapped stdio MCP server keep its stdout clean? **Partly answered (decision 132):** the same fields, the same engine; the gate profile is the lane profile. No sandboxed process writes git state, since only the daemon commits. Answered for repo MCP servers (decision 133): srt adds nothing to a stdio server's stdout (measured).                                                                                                                                                                                                                                       | the gate profile, D6 and D7                                                              |
| 14  | Can a sandboxed program read the canary Keychain item through Security.framework directly (`SecItemCopyMatching` from a compiled or `ctypes` caller), not through `security`? Do Apple Events and `launchctl` stay refused with `allowAppleEvents: false`?                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | whether the Keychain deny holds beyond the `security` binary                             |
| 15  | Does the whole 10db gate pass under the `srt` gate profile, with D9's changes and D14's temp directory? **Answered (decision 132):** yes, with e2e skipped (§7).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | the exit criterion of the pre-plan spike                                                 |

## 9. The guard findings parked by accounts Task 7

Accounts Task 7 parked these findings for the re-scoped guard task. Each closes in one of two ways:

- **moot:** the kernel denies the read, whatever the shell text says;
- **fix:** policy correctness, because the guard and the permission matcher share one scanner.

D12 is built, so the guard's credential rules are deleted and every row closed as moot (R3) no longer has
anything in the guard to fix. The file tools' resolved-path check stays.

| Finding                                                                                                                                                                                                           | Closes as                                                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cd ~ \|\| cd /tmp && cat .claude.json` and the other conditional or piped `cd` shapes judged from the `cd` target alone                                                                                          | moot (R3)                                                                                                                                                                                                                                                                       |
| `cd` narrowing after a conditional or piped `cd`                                                                                                                                                                  | moot (R3)                                                                                                                                                                                                                                                                       |
| `${x:-a <<EOF}` opening a here-document bash never opens, hiding a `cd`                                                                                                                                           | Moot (R3) as a credential guard. The permission matcher already rejects these shapes, because `$` or `<` makes a segment non-literal; Task 7R keeps rows that prove it. Its fail-closed fix covers parses the scanner marks uncertain, such as an unclosed quote or a stray `)` |
| Here-document detection off for words that contain `$`, a backtick, `{` or `[`                                                                                                                                    | the same                                                                                                                                                                                                                                                                        |
| Here-strings attached to a word (`cat<<<…`)                                                                                                                                                                       | the same                                                                                                                                                                                                                                                                        |
| `${…}` split on `;`, `&&` and spaces                                                                                                                                                                              | the same                                                                                                                                                                                                                                                                        |
| `tar` long-option abbreviations misleading mode detection                                                                                                                                                         | moot (R3)                                                                                                                                                                                                                                                                       |
| An escaped space joins words, so `git\ status` matches a `git status` rule                                                                                                                                        | fix: a stored rule skips a card the builder would have seen. Inside the sandbox it is a policy bug, not a breach                                                                                                                                                                |
| Keychain commands (`security`)                                                                                                                                                                                    | moot once `~/Library/Keychains` and `/usr/bin/security` are denied (spike 13 check 4)                                                                                                                                                                                           |
| A Keychain command behind an escape (`s\ecurity …`)                                                                                                                                                               | moot (R3) once `~/Library/Keychains` and `/usr/bin/security` are denied                                                                                                                                                                                                         |
| Paths the guard can't read from the text: `H=~; cat $H/.claude.json`, `~/../$USER/…`, `$(echo ~)/…`                                                                                                               | moot (R3)                                                                                                                                                                                                                                                                       |
| Interpreter code that builds a protected path, such as `node -e` or `python3 -c` joining `$HOME`                                                                                                                  | moot (R3)                                                                                                                                                                                                                                                                       |
| The `$(` scanner ignores quotes, so a crafted `echo "$(echo '(')"; cd ~; …` hides a `cd`                                                                                                                          | moot (R3)                                                                                                                                                                                                                                                                       |
| `ditto` and `zip -r` walk a protected directory, as does a walker with no path after `cd ~`                                                                                                                       | moot (R3)                                                                                                                                                                                                                                                                       |
| zsh glob alternation names a protected path: `cat ~/.cl(aude.json\|)`                                                                                                                                             | moot (R3)                                                                                                                                                                                                                                                                       |
| `( cd ~ ) )` and other parentheses that don't pair                                                                                                                                                                | moot (R3)                                                                                                                                                                                                                                                                       |
| False denies: an unresolved `cd "$(git rev-parse --show-toplevel)"` refuses what follows with a misleading reason, `${!arr[@]}` loops are refused, and Bash readers of the session's own tool results are refused | moot (R3): the re-scoped guard drops the text rules behind them                                                                                                                                                                                                                 |
| Wrapper flags the guard reads loosely: abbreviated or unknown long options of `nice`, `timeout` and `stdbuf` (`--adj`, `--sig`, `--out`), `env` short flags outside its set, flag clusters                        | moot (R3). The guard refuses only `env` with a split string or an `env` long option not spelled in full; the permission matcher fails closed on every flag outside a wrapper's exact flags (decision 119)                                                                       |
