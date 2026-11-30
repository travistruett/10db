# How 10db keeps agents contained

10db runs several AI coding agents at once on your Mac, unattended, each working on a real repository.
That only works if a confused or manipulated agent can't hurt anything outside the work it was given.
This page explains how 10db makes sure of that, how we check it, and what it doesn't cover.

For the full engineering detail, every rule and how it is enforced, see the threat model:
[docs/architecture/03-trust-boundaries.md](architecture/03-trust-boundaries.md).

## The problem

An agent ("lane", in 10db) reads a lot of text it didn't write: the repository, dependency source, issues,
web pages, test output, other agents' notes. Any of that can contain instructions. So 10db assumes the worst:
**any lane might be steered by something it read, and will then use every tool it has like an attacker would.**

Meanwhile it is running on your machine, next to your SSH keys, cloud credentials, GitHub login, other
projects and 10db's own controls. And unlike an assistant you watch, nobody approves each step.

So the rule is simple: **nothing an agent can influence ever runs outside a sandbox, and nothing in a
sandbox can reach what it doesn't need.** Approvals and warnings in the inbox are a convenience on top, never
the thing holding the line.

## The three walls

```mermaid
flowchart LR
  subgraph mac["Your Mac"]
    direction LR
    secrets["Your secrets<br/>~/.ssh, cloud keys, gh token,<br/>other projects, 10db's data"]
    subgraph box["macOS kernel sandbox (Seatbelt)"]
      lane["Agent's commands<br/>and everything they start"]
      gate["Checks before shipping<br/>(tests, build, lint)"]
      mcp["Tool servers the<br/>repo declares"]
    end
    checkout["The project checkout<br/>(the only place work is written)"]
    daemon["10db daemon<br/>(commits, pushes)"]
  end
  github["GitHub"]
  lane -- write --> checkout
  gate -- write --> checkout
  box -. "blocked" .-x secrets
  daemon -- "plain-data commit<br/>(runs no repo code)" --> checkout
  daemon -- "push to the recorded URL" --> github
```

### 1. The agent runs in a sandbox

Every command an agent runs, and everything that command starts, runs inside macOS's kernel sandbox
(Seatbelt, the same engine Claude Code uses). The sandbox is always on; there is no switch to forget.

Inside it, an agent:

- **reads** only what the work needs: its project checkout and the toolchains it builds with (node,
  cargo, git and so on, opened file by file, never their config folders). Your home folder, `~/.ssh`,
  keychains, cloud configs and other projects are simply not there.
- **writes** only its checkout and its own temporary folder. Package caches are per agent and deleted
  afterwards, so one agent can't plant code that another later runs.
- **sees no credentials.** Its environment is rebuilt from an allowlist: no GitHub token, no SSH agent,
  no cloud keys.
- **reaches only the project's allowed hosts.** Every other connection goes to a proxy that refuses it.
- **can't touch git's internals.** `.git` is read-only to every agent, for every project, so it can't move
  branches, plant hooks or rewrite history. Agents can't push at all.

The agent's file tools (read, edit, search) run inside Claude Code itself, so 10db checks every path they
touch the same way: real paths only, links resolved, secrets refused.

### 2. The checks run in a sandbox too

Before work ships, 10db runs the project's checks: tests, build, lint. Those are code the agent may have
written, so they run in the same kind of sandbox, through
[`@anthropic-ai/sandbox-runtime`](https://github.com/anthropics/sandbox-runtime): the same reads,
their own temporary folder, no credentials, no Docker, and only the project's network. A test that tries to
read your SSH key finds nothing there. A check that is killed or crashes counts as a failure, never a pass.

The same applies to tool servers ("MCP servers") a repository declares and you approve: each runs in its
own sandbox, with nothing but the values you approved, and it reaches only the internet hosts its approval
names (in the repository's `.10db/mcp-hosts.json`, shown on the approval card), or none.

### 3. 10db's own git can't be tricked

10db itself commits and pushes the work, outside any sandbox, so it must never run anything the repository
controls. Git normally runs plenty of repository code: hooks, filters, file-type drivers, file monitors,
submodules. 10db switches every one of those off on every call and commits files as plain data. It commits
only on the branch recorded for the work, only in the checkout recorded for the project, and pushes only to
the URL recorded for it. If anything about the checkout changed underneath it, it stops and asks you instead.

## What an agent can and can't do

| An agent can                                | An agent can't                                                   |
| ------------------------------------------- | ---------------------------------------------------------------- |
| Read and change its own project's files     | Read your home folder, `~/.ssh`, keychains or cloud config       |
| Run builds and tests                        | Get your GitHub token, SSH agent or cloud keys                   |
| Use the project's toolchains                | Write outside its checkout and temporary folder                  |
| Reach the hosts you allowed for the project | Reach any other host                                             |
| Ask you for something in the inbox          | Change git history, branches or hooks, or push                   |
|                                             | Touch another project, another agent's files, or 10db's own data |
|                                             | Make the checks pass by crashing or being killed                 |

Worktree mode, where each task works in its own git worktree, adds no process outside the sandbox: the daemon's worktree git calls run under the same config as its other git calls, and the seed copy of ignored directories runs nothing.

## How we check it

- **A live test against the real Claude Code.** It starts real agent sessions and has them try to break out:
  read planted secret "canaries", write to `.git`, hard-link around the rules, reach blocked hosts, find
  tokens, call a sandboxed tool server. Every attempt must fail while normal work still succeeds. It runs
  after every Claude Code upgrade.
- **Sandbox tests on every pull request.** The checks sandbox and the tool-server sandbox have their own
  tests against the real macOS sandbox, run in CI on macOS for every change.
- **Independent adversarial review.** Every security change is reviewed by a separate reviewer whose job is
  to break it, and every hole found becomes a test that fails first.
- **Proven on itself.** 10db's own full set of checks passes inside the sandbox.

## What it doesn't cover

Being honest about the edges is part of the design:

- **Not a virtual machine.** The sandbox is the macOS kernel's own, shared with the rest of your Mac. A bug in
  macOS's sandbox would matter; a VM or a cloud container wouldn't have that exposure.
- **Allowed hosts are allowed both ways.** If a project lets agents reach a host, an agent could send data
  there too. Keep the list short.
- **The agent can use its own account.** A steered agent can spend the Claude usage its project is given.
- **Some tools can't run sandboxed yet.** Repositories that use Git LFS can't ship through 10db; pnpm 12 can't
  install packages inside an agent (you get a card to run it yourself); browser end-to-end tests are skipped
  inside the sandbox and run in CI instead; checks that need Docker fail with a clear reason.
- **One macOS user.** 10db, the agents and you share a user account, so anything already running as you
  (malware, say) is out of scope. When you share the Mac, other devices on your tailnet reach it through
  `tailscale serve` with device tokens only; the daemon still binds only `127.0.0.1`, and a device token never
  expires until you revoke it. A laptop that shows another Mac keeps its token for that host in the login
  Keychain, never in a file or the window's storage. A phone's push carries only a card's kind and its task's headline (and the id a tap
  opens), never its body, options or paths, because a lock screen is public; the daemon posts only to the
  browsers' own push services (Google, Mozilla, Apple, Microsoft), never to an address a device names.
- **Merged code is yours to review.** Once you merge an agent's pull request, its code runs wherever your
  code runs. Review and CI before merge are that boundary.
- **New and unaudited.** This is young software built by one person with AI help, without an outside audit.

## A chat that writes in Your folder

A chat edits Your folder only while its turn holds it. 10db's writers (a task, a pass, its own git work) keep the
folder to themselves, so a chat that can't hold it reads only. While it holds, the sandbox keeps `.git` closed and the
guard judges each edit on its real path, so a symlink, a case-variant name or a protected path (`.claude/settings.json`,
`.mcp.json`) is refused or asked. A chat's git writes go through the daemon's tools, which run with hooks, filters and
submodule recursion off, under the repo lock, with no force option and no `10db/…` branch. Pushing and opening a pull
request are judged, and merging is limit 4. The sandbox holds no credential helper, `gh` token or agent socket, so a
push from the shell has nothing to sign in with. A background agent or job from a turn is stopped when the turn gives
the folder back. Not covered: the builder's own MCP servers run outside the sandbox, so a write through one is judged,
not held (`docs/superpowers/specs/2026-11-11-10db-sessions-design.md` §7.3). The decision is
`architecture/decisions/2026-11-15-a-chat-writes-under-the-folder-hold-and-10dbs-writers-keep-it-alone.md`.

## Do It: a chat's work handed to a task

Do It makes the chat's work a task in a separate copy, or a pass of one in Your folder (`docs/superpowers/specs/2026-11-11-10db-sessions-design.md`
§7.3; decision `architecture/decisions/2026-11-16-do-it-hands-a-chat-to-a-task-or-a-pass-of-one.md`). The whole-project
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

## A chat in your own terminal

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
`architecture/decisions/2026-11-16-open-in-terminal-runs-the-agents-own-tui-outside-the-sandbox-holding-your-folder.md`.

## Review links

**Built in R1, R2a and R2b** (`docs/superpowers/specs/2026-11-28-10db-review-loop-design.md`): the road a reviewer's
browser takes to a preview, set up in Settings › Remote Access › Review Links, and links made in a Workbench
page's Share for Review dialog (or the daemon's API); a reviewer's notes come back as one Feedback card. The setup is `docs/review-router-setup.md`, a project's guest
commands are `docs/review-guest-mode.md`, and the design is
`architecture/decisions/2026-11-28-reviewers-reach-a-preview-through-a-router-on-cloudflare-and-a-door-that-takes-only-signed-requests.md`.

A reviewer's request goes **router → tunnel → door → the preview's server**:

- **The router** is a Cloudflare Worker you deploy in a Cloudflare account used for nothing else. It checks
  every host by name and every label's signature before it touches anything, signs each request it sends on,
  and keeps no preview bytes. It holds a Cloudflare token that makes and deletes tunnels and DNS names, which is
  why the account holds nothing else.
- **The tunnel** is `cloudflared`, a pinned and checked copy, run by the daemon only while something holds it
  (Test, or a link that serves). It dials out; no port on the Mac or the network is opened.
- **The door** is a small process of 10db's own on a Unix socket in `~/.10db/review-door/`. It forwards only
  requests the router signed under the door key, only to a server its table names, and never calls the daemon.
  It runs under the same kernel sandbox as the gate.

**What Cloudflare and the router see:** every preview byte a reviewer loads, the notes they send, and the names
of the links. They never see a 10db token, the database, source that isn't served, or a model key. The Mac keeps
the control token, the tunnel's token and the door key in the login Keychain and nowhere else; the Mac holds no
Cloudflare API token (the deploy script reads one from the Keychain only to deploy). Someone who broke into the
router or the Cloudflare account could read live previews and sign requests to the door, which reach only the
servers a live link names; they can't reach the daemon, its API or another port.

**A link's address is kept** in 10db's database (`review_links.url`) so Copy Link can show it again; the router
still holds only its hash. A lane and the gate can't read the data directory, but a copied database or backup
holds working links until each expires (at most 30 days). New Link and End All kill an address on the Mac at
once; the address is in no event, log line, notice or card. It leaves the Mac only to the builder's own clients.

**The picker's script runs on the app's origin.** The door adds `<script src="/__10db/picker.js">` to the app's
HTML so a reviewer can point at an element. Whatever the app's page can do, the script can; the build is the
builder's own code, and the script reports a pick (a selector, a box, the element's text) to the shell by
`postMessage`. The shell takes a message only from the frame's window and the app's origin, checks each field,
and treats it as the page's claim, never as the reviewer's act: a build can draw a fake "asleep" screen in its
own frame, as it can draw anything there. A reviewer's words and picks are untrusted text: shown as plain text,
and sent to an agent only inside a fenced block labelled as data, when the builder presses Send or Make Task.

**The reviewer's browser policy** (a second `Content-Security-Policy` the door adds, naming the build's own
origin and the link's Browser Hosts) is a guard against a careless build, not a boundary: a page can still
navigate away, and a build that loads a font or script from an unlisted host shows without it.

**The sandbox is the boundary, not the tunnel's configuration.** Whoever can write a tunnel's configuration on
Cloudflare's side can point `cloudflared` anywhere, so `cloudflared` runs under its own Seatbelt profile
(`architecture/decisions/2026-11-28-cloudflared-runs-under-its-own-seatbelt-profile-which-leaves-port-7844-open-to-any-host.md`):
it can reach the door's socket and outbound port 7844, and listen on loopback for its own metrics. Loopback is closed on every port, and
so is every other port on every other host.

**The hole: port 7844 is open to any host.** Seatbelt can't name Cloudflare's edge, so the profile allows port
7844 to any address. A device on any network the Mac is on (the home network, a tailnet, a VPN) that listens on
7844 is reachable by a tunnel someone repointed from Cloudflare's side. Nothing else on those networks is. The
follow-up that closes it is a forwarder outside the sandbox that dials only Cloudflare's published addresses,
with the profile allowing only that forwarder.

**No WebSockets yet.** `cloudflared` can't upgrade a connection to a Unix socket, so the door answers an
`Upgrade` with 501
(`architecture/decisions/2026-11-28-the-review-door-takes-no-websocket-in-the-first-version.md`); an app that
needs one shows without it.

Connect, Test and Disconnect work only in the 10db window on the Mac itself: connecting hands a router the means
to reach this Mac's previews, so a paired device, another Mac's window and the dev UI are refused. No agent can
call them.

### A link's guest server

A link serves a build of one page's work, made from the commit Sign Off would land, in a worktree of its own: never
Your folder or its dev server. Its four commands (build, start, sign-in, teardown) run under the gate's kernel
sandbox:

- **What the sandbox confines.** The start, sign-in and teardown commands reach no host off the Mac; the build
  reaches only the project's allowed hosts. None reads a `.env*` file or inherits a secret-named variable. Docker
  is off unless the project's `guestDocker` is on, whatever its own Docker switch says; with it on, nothing about
  the guest's egress is confined.
- **Loopback, the narrowed claim.** A link needs Allow loopback, so the guest server, like the page's agent, can
  reach every server on the Mac's localhost, the dev database included. 10db does **not** claim a link holder has
  no path to the Mac's other services: a change an agent makes can show a local service, or source the build can
  read, in the preview. Point the guest at its own data. A guest server can knock on the daemon's port, where it
  holds no token.
- **The bind check.** Every 30 s 10db reads what the server's process tree listens on and stops a link whose
  server listens beyond loopback. The kernel lets a sandboxed process with loopback on bind any address, so the
  check catches an accident; it is not a wall against a server working to evade it. With Docker on it checks
  every listener on the guest's port, so a container's other published ports go unseen.
- **Who may make a link.** Only the builder's clients: the 10db window and a paired device (`POST`, `GET` and
  `DELETE /review-links`). A lane, an MCP session, the builder bridge, the dev UI and a screen's render token are
  refused: a link sends a build of the builder's work out. The link's secret is answered once and never stored;
  the Mac keeps its SHA-256, and a password goes to the router only as a PBKDF2 hash and salt.

## Reporting a problem

If you find a way out, please report it privately as described in [SECURITY.md](../SECURITY.md).
