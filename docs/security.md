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

So the rule is: **every command an agent runs stays in a sandbox, and nothing in a sandbox can reach what it
doesn't need.** For those commands, approvals and warnings in the inbox are a convenience on top, never the
thing holding the line. A few things an agent drives have to run outside the sandbox: its own file tools, its web tools,
the browser it tests in, and tool servers of your own. Each is fenced another way, and this page says how, and
where that fence is thinner. Only you can lift the sandbox: in a chat you are in, or by allowing Docker, which 10db also turns on
when your project's own check command needs it.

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
(Seatbelt). For a task's agent the sandbox is always on; there is no switch to forget. A Claude Code lane runs
under Anthropic's [`sandbox-runtime`](https://github.com/anthropics/sandbox-runtime); a Codex lane runs under
Codex's own Seatbelt sandbox, which 10db gives the same paths and hosts, with the gaps listed below.

Inside it, an agent:

- **reads** only what the work needs: its project checkout and the toolchains it builds with (node,
  cargo, git and so on, opened file by file, never their config folders). Your home folder, `~/.ssh`,
  keychains, cloud configs and other projects are simply not there, except the skills and plugins you
  let come along, read-only.
- **writes**, from its commands, only its checkout and its own temporary folder. Package caches are per agent and deleted
  afterwards, so one agent can't plant code that another later runs.
- **sees no credentials.** Its environment is rebuilt from an allowlist: no GitHub token, no SSH agent,
  no cloud keys. Under Claude Code, and in every check, it can't read the environment of your other running programs
  either (see what it doesn't cover).
- **reaches, from its commands, only the project's allowed hosts.** Every other connection goes to a proxy
  that refuses it.
- **can't touch git's internals.** `.git` is read-only to every agent, for every project, so it can't move
  branches, plant hooks or rewrite history. A task's agent can't push at all. In a chat or a pass you are
  in, a commit or push goes through 10db: judged in a chat, asked on a card in a pass. It is never a force
  push, and a pass never pushes main or the base branch.

An agent's file tools (read, edit, search) are not commands: they run in the agent's own process, outside
the kernel sandbox. So 10db checks them in software. Every edit, from Claude Code or Codex, is judged on its
real path before it happens: links resolved, `.git` and protected files refused. Claude Code's read and search
tools get the same path check. Codex has no separate read tool; its reads are shell commands, which the
sandbox holds like any other. That check runs once per call, so it can be raced (see what it doesn't cover).

### 2. The checks run in a sandbox too

Before work ships, 10db runs the project's checks: tests, build, lint. Those are code the agent may have
written, so they run in the same kind of sandbox: the same reads, their own temporary folder, no
credentials, no Docker unless the project allows it, and only the project's network. A test that tries to read your SSH key finds
nothing there. A check that is killed or crashes counts as a failure, never a pass.

The same applies to tool servers ("MCP servers") a repository declares and you approve. One that runs as a
program runs in its own sandbox, with nothing but the values you approved, and it reaches only the internet
hosts its approval names (in the repository's `.10db/mcp-hosts.json`, shown on the approval card), or none.
One that is a web address is a connection to the address you approved.

**Your own MCP servers are different.** The ones in your own Claude Code or Codex config come along to agents
only once you approve each one in Settings › Trust. A plugin's servers come with the plugin you enabled. On a
Claude plan, your claude.ai connectors (mail, documents and the like) come along unless you switch them off in
10db, even ones you turned off in Claude Code. Each can be switched off per server or per project.

They run outside the sandbox, as you, with your access, because that is what they are for. So the sandbox
doesn't hold them; 10db does. An unattended agent's call through one is skipped, unless you approved that
exact call before. In a pass you are in, each call asks you on a card. In a chat,
the chat's judge decides each call, and it is a card only where no judge runs. 10db won't start a server
whose program or folder lies where an agent can write.

### 3. 10db's own git can't be tricked

10db itself commits and pushes the work, outside any sandbox, so it must never run anything the repository
controls. Git normally runs plenty of repository code: hooks, filters, file-type drivers, file monitors,
submodules. 10db switches every one of those off on every call and commits files as plain data. It commits
only on the branch recorded for the work, only in the checkout recorded for the project, and pushes only to
the URL recorded for it. If anything about the checkout changed underneath it, it stops and asks you instead.

## The browser an agent tests in

When an agent changes something you'd see, it checks the result in a real browser: it opens the app, signs
in as a test user and takes screenshots. That browser is a pinned, headless Chromium that 10db starts
**outside** the agent's sandbox, with Chromium's own sandbox on. It is fenced in a different way:

- every request goes through a proxy 10db runs, which allows only `localhost` ports the agent's own
  sandboxed commands opened, or containers it started when the project allows Docker (or, for a check in
  your own project folder, your app's configured address);
- it can't reach the internet, 10db's own port, another agent's servers or a `file:` URL, and it can't
  download files;
- it holds no credentials but the test user's session, which 10db signs in with your project's own
  dev-login command.

An agent can start a server to test only when the project allows local servers or Docker, both off by
default. The before-and-after pictures of a change come from the same pinned
browser, fenced to your app's address alone. For 10db's own UI it may also make read-only calls to 10db
with a read-only token.

## What an agent can and can't do

| A task's agent can                              | A task's agent can't                                              |
| ----------------------------------------------- | ----------------------------------------------------------------- |
| Read and change its own project's files         | Read your home folder, `~/.ssh`, keychains or cloud config        |
| Run builds and tests                            | Get your GitHub token, SSH agent or cloud keys                    |
| Use the project's toolchains                    | Write outside its checkout and temporary folder from its commands |
| Reach the hosts you allowed for the project     | Reach any other host from its commands                            |
| Check its work in a browser on its own servers  | Change git history, branches or hooks, or push                    |
| Use your own MCP servers, each call you approve | Touch another project, another agent's files, or 10db's own data  |
| Ask you for something in the inbox              | Make the checks pass by crashing or being killed                  |

## Chats and your own terminal

A chat with an agent in your project folder works under the same sandbox and judge as any agent. It can edit
the folder only while no task is writing there, and its git actions go through 10db, with no force push.

Two things in a chat lift the sandbox, and only because you chose them. A chat can ask to run one command
outside the sandbox, and it runs only if you say yes on its card. **Full access**, off by default and turned
on per chat after a confirmation, runs that chat the way Claude Code or Codex runs in your terminal: no 10db
sandbox, your own setup, and only the agent's own judge. Tasks never get either.

**Open in Terminal** is the exception, and it says so every time you use it. It continues a chat in the
agent's own terminal app, outside 10db's sandbox and judge, as your own agent with your access. The agent's own
prompts guard it there. 10db still keeps your keys off its command line and out of the script it hands you,
and loads none of the project's settings or hooks into it.

## Network and remote access

- **No open ports by default.** 10db listens only on `127.0.0.1`, so nothing off your Mac can reach it.
- **Sharing your Mac is off until you turn it on.** Share this Mac puts 10db on your Tailscale network
  through `tailscale serve`: HTTPS, your tailnet only, never the public internet. Only paired devices get in,
  each with its own token. **A paired device can do what the 10db window can**, running commands on your Mac
  included, and it can pair another device. Three things stay with the window on the Mac: the Cloudflare sign-in that
  sets up review links, getting the Mac's certificate and turning Tailscale on. **A device token doesn't expire**; it
  works until you revoke the device, which closes its connections at once. A laptop keeps its token in the login
  Keychain; a phone keeps it in the browser's storage for the 10db page.
- **Sharing also opens a second port for your projects' own apps** (4320 by default, tailnet only). It shows an app to a
  browser that a paired device or the window opened it for, through a link that works once within 30 seconds, and it
  reaches nothing of 10db. Revoking the device ends it. Your projects share that one address: opening another
  project clears what the last one stored in that browser, but while a tab of the first stays open, its page can read the
  second's app.
- **Treat a paired phone as a key to 10db, and revoke it if you lose it** (Settings › Devices). Revoking doesn't undo
  what it did, and a session with Full access could have run anything on your Mac. In 10db, look for three things: a device you don't know in Devices, a link you didn't make in
  Settings › Remote Access, and, under Review Links there, a link service that isn't yours. Remove, revoke or
  disconnect what you find.
- **Phone notifications** carry only a card's kind and a short headline, never its body, options or paths,
  because a lock screen is public. 10db posts them only to the browsers' own push services (Google,
  Mozilla, Apple, Microsoft), never to an address a device names.

## Review links

Review links let someone without 10db see a preview of your work and leave notes. A reviewer's request goes
through a small router you deploy in your own Cloudflare account, a tunnel that dials out from your Mac (no
port is opened), and a door process of 10db's that forwards only requests the router signed, only to the
preview server a live link names. Setup is in [docs/review-router-setup.md](review-router-setup.md), and the
full detail is the threat model's §4.15.

What to know:

- **Cloudflare and the router see what a reviewer sees:** every preview byte, the notes and the link names.
  They never see a 10db token, 10db's database or a model key. Use a Cloudflare account
  for nothing else.
- **Setup signs in to Cloudflare once.** 10db can then edit Workers in the account you tick, for the seconds it
  takes to connect your Mac. It never saves that permission, and gives it up before it finishes.
- **A link opens your app itself, running in a copy.** Anyone with the link can use it as the signed-in user and can
  read the project's code, since a development server sends its source. What they save stays in the copy.
- **A shared copy can reach your Mac's other local servers.** Like an agent's own server, it can reach anything on
  `localhost`, your dev database included. Give copies data of their own.
- **Port 7844 is open to any host.** The tunnel runs in its own sandbox, but Seatbelt can't name Cloudflare's
  servers, so its outbound port 7844 is open to any address. A device listening on 7844 on a network your Mac
  is on could be reached by a tunnel someone repointed, from Cloudflare's side or by connecting your Mac to a link
  service of theirs with a paired device. A forwarder that closes this is
  designed, not built.
- **A link lasts at most 30 days.** Its address is kept in 10db's database so you can copy it again, so a
  copied database or backup holds working links until they expire. New Link and End All kill one at once.
- **No WebSockets yet.** An app that needs one shows without it.

## How we check it

- **Live tests against the real agents.** They start real agent sessions and have them try to break out.
  Claude Code's reads planted secret "canaries", writes to `.git`, hard-links around the rules, reaches for
  blocked hosts, hunts for tokens and calls a sandboxed tool server; Codex's tries the same reads, writes and
  hosts. Every attempt must fail while normal work still succeeds. They need real accounts, so they run by
  hand, never in CI: Claude Code's after every Claude Code upgrade, Codex's before a new Codex version is
  merged.
- **Sandbox tests on every pull request.** The checks sandbox and the tool-server sandbox have their own
  tests against the real macOS sandbox, run in CI on macOS for every change to the sandbox code or the
  modules those tests cover.
- **Independent adversarial review.** Every security change is reviewed by a separate reviewer whose job is
  to break it. A hole found in the sandbox, permissions or trust code gets a test that fails first.
- **Proven on itself.** 10db's own checks pass inside the sandbox, with its browser end-to-end tests left to CI
  and local servers and two package hosts allowed.

## What it doesn't cover

Being honest about the edges is part of the design:

- **Not a virtual machine.** The sandbox is the macOS kernel's own, shared with the rest of your Mac. A bug in
  macOS's sandbox would matter; a VM or a cloud container wouldn't have that exposure.
- **Allowed hosts are allowed both ways.** If a project lets agents reach a host, an agent could send data
  there too. Keep the list short.
- **The agent can use its own account.** A steered agent can spend the usage its project is given.
- **Your own MCP servers act as you.** An approved server can do anything you can, and what it returns reaches
  the agent. The judge decides each call; the sandbox doesn't hold it. The check on where a server's program
  lives is a check, not a wall: a script that starts another program passes it. Approve only servers you'd
  trust an agent with.
- **An agent's own file tools run outside the kernel sandbox.** Claude Code's edit and read tools run in its
  own process. 10db checks each path once, links resolved, before the call. An agent that races a background
  job to swap a folder for a link after that check can make an edit land anywhere your user can write, a shell
  startup file included. Codex edits are treated the same until measured. Today only a raced write into a
  watched checkout's sensitive files is noticed.
- **Docker is a way out.** A project can allow Docker, and 10db turns it on by itself when the project's own
  check command runs docker, leaving a card. A container can mount any folder on your Mac, so with Docker on,
  agents and checks can reach outside the sandbox.
- **The web tools are judged, not walled.** With the Web switch on (the default), an agent's web fetch and
  search run from the agent itself, outside the proxy, and its judge decides each one. A search Codex runs
  itself is not judged.
- **DNS lookups are refused** in the checks and in Codex's default sandbox. In Claude Code lanes that is not yet
  measured.
- **Local servers can listen beyond your Mac.** With a project's local-servers switch on, a server an agent
  starts can listen on every network interface, not only `localhost`, so other machines on your network can
  reach it unless the macOS firewall stops them.
- **Codex lanes have fewer guards than Claude Code lanes.** Codex's sandbox follows the same rules, except that
  every Codex command can read and write `/private/tmp`, and a file installed in a toolchain folder after a
  session starts is readable to it. Its hooks see less: no separate read check, and no
  input an agent types into a running command.
- **Your other programs' environments.** macOS shows a program the starting arguments and environment of every
  other program you run, unless a sandbox refuses it. The checks, a repository's MCP servers and Claude Code lanes
  refuse it. A Codex lane's sandbox is Codex's own, so 10db doesn't promise it there.
- **Testing touches your dev data.** A check in your own project folder signs in as a test user and can write
  test data into your local dev database. A cookie on `localhost` is sent to every local port, so a server the
  agent starts can receive that test user's session.
- **Some tools can't run sandboxed yet.** Repositories that use Git LFS can't ship through 10db; pnpm 12 can't
  install packages inside an agent (you get a card to run it yourself); browser end-to-end tests that use
  WebKit fail in the sandboxed checks, so skip them when `TENDB_SANDBOX=1` and run them in CI, as 10db does;
  checks that need Docker fail with a clear reason unless the project allows Docker.
- **One macOS user.** 10db, the agents and you share a user account, so anything already running as you
  (malware, say) is out of scope.
- **Merged code is yours to review.** Once you merge an agent's pull request, its code runs wherever your
  code runs. Review and CI before merge are that boundary.
- **New and unaudited.** This is young software built by one person with AI help, without an outside audit.

## Reporting a problem

If you find a way out, please report it privately as described in [SECURITY.md](../SECURITY.md).
