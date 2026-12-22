# A share runs the project's own app in a copy

- **Date:** 2026-12-21
- **Supersedes:** `decisions/2026-11-27-a-guest-sees-a-built-sandboxed-preview-never-the-dev-server.md`

## Decision

- A review link opens the project's own app, the one App Preview starts, running in a copy at the page's review
  commit. It is started, signed in, counted against the memory budget and stopped by the app runtime, as every
  other copy's app is. There are no guest commands: a project that 10db can start in a copy can be shared.
- **The copy holds the commit and its installed packages, nothing else of Your folder**: no `.worktreeinclude` file, no
  seeded folder. Its setup and install use the project's hosts. The app and its sign-in reach no internet host.
- **The reviewer uses it for real.** What they save goes to the copy's own data, which lasts as long as the link, a restart
  of 10db included. Start Over makes a new copy at the page's newest work, at the same address.
- **The door opens only to an app that is proved.** The daemon keeps the app's address in memory and gives it to the door only
  while every listener on its port is a process or container the runtime started, asked every ten seconds. Every doubt
  closes the door, and it closes before the app is let go of.
- **The door refuses a development server's own tools** by a rule table (`review-door/dev-app.ts`): consoles, inspectors, stack
  frames, source maps, dotfiles, files outside the copy. A server error keeps its status and loses its
  body. It answers `Origin` and `Referer` checks by naming the app's own origin where the browser named the link's.
- **A page may take as long as it needs to be made the first time.** The door shows that it is being prepared and hands over the
  answer when it comes, so the router's four seconds are not the app's limit.
- A live-reload socket is not carried. The page gets a stand-in for its framework's own socket that never connects, so a page does not
  reload itself for want of it. Any other socket is refused, as
  `decisions/2026-11-28-the-review-door-takes-no-websocket-in-the-first-version.md` says.
- Whoever holds the link can open it. It carries 256 random bits and may have a password; there is no sign-in by email, and
  the reviewer's name on a link is a label.
- Docker follows the project's own setting for its copies. An app may listen beyond loopback, as in every copy.

What it doesn't stop, each a known cost:

- A holder of the link can read source. A Next app sends its front-end code; Vite serves any file of the commit that is
  asked for by name. Error text inside a page that did load can name folders of this Mac.
- An app's own live connection (chat, presence) does not work through a link.
- The rule table is a list, and a list can miss a tool. What is behind a miss is still a sandboxed process with no
  internet host, no `.env*` file and no secret-named variable, whose data is a copy's.
- Loopback is all or nothing, so a request that can make the app fetch a local address reaches the Mac's other servers.
- What a container can reach is not confined.

## Why

- The build-only link was never used: it needed four commands per project, nobody wrote them, and a real project's
  production build needed settings its development app doesn't. The one part of 10db that already starts a project's app
  reliably, away from Your folder and with its own data, is the copy.
- The reasons to refuse a development server were reasons to refuse the builder's: it runs with their `.env`, changes as
  they work and talks to their data. A copy at a commit does none of the three.
- What is left is that a development server is a debugging tool with a web page on it. A door in front of it that knows
  the tools is a smaller cost than a second way to build and run every project, which would drift from the first.
- Showing recordings or pictures in place of the app was turned down: a reviewer can't point at an element, type or save.
- Showing the builder's running app read-only was turned down: a request that only reads still shows their data, and which
  requests write is the app's to know.
- Rewriting `Host` to the link's name, so the app builds its own links with it, was turned down: development servers refuse a
  `Host` they don't know, and the setting that allows one is a different file in every framework.
