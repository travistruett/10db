# Develop 10db

Prerequisites: Homebrew, the Xcode Command Line Tools, and [mise](https://mise.jdx.dev) (`brew install mise`)
activated in your shell with `eval "$(mise activate zsh)"` in `~/.zshrc`. The complete new-machine
checklist is in [CONTRIBUTING.md](../CONTRIBUTING.md#set-up).

- `mise install && pnpm install`: install the pinned tools, the dependencies and the git hooks.
  This includes Rust (about 1 GB). `make setup` does the same and asks before installing Rust.
- `pnpm dev`: run the daemon and the browser UI with a shared dev token, with state in `.dev/`. It prints their URLs.
  The UI takes port 1420 and the daemon 4317 when they are free, else other free ports, so several worktrees can run
  `pnpm dev` or `pnpm dev:window` at once; the review router and the website pick theirs the same way (8787 and 8788
  first). `TENDB_UI_PORT` or `TENDB_PORT` fixes one, and a fixed port that is in use stops the run
  (`scripts/dev-ports.mjs`). Here `TENDB_TAILSCALE`
  defaults to `off`, so Settings > Remote Access says "Remote Access needs Tailscale". To try sharing from it:
  - `TENDB_TAILSCALE=on pnpm dev` uses the Tailscale CLI on this Mac, which must be installed and signed in.
    Sharing from this daemon changes this Mac's Tailscale serve settings, which the installed 10db app uses too.
  - `TENDB_TAILSCALE=on TENDB_TAILSCALE_CLI=$PWD/apps/desktop/e2e/fake-tailscale.mjs pnpm dev`, from the checkout
    root, uses the e2e's fake CLI instead. It keeps the serve mapping in a file and names the Mac `mac.e2e.ts.net`, so
    nothing is shared beyond this Mac. `TENDB_TAILSCALE=on` is needed with the path too: the default `off` makes the path do
    nothing.
- Keys you enter in a dev daemon (`pnpm dev`, e2e, live tests, a bundle on another data dir) live in the login
  Keychain under service `10db-dev`, never under `10db`, where the installed app keeps your real ones. So a dev run
  starts with none of the installed app's keys; enter the ones it needs in its own Settings.
- `pnpm --filter @10db/desktop dev:shell`: open the Tauri window ("10db Dev", its own app identifier, data in `.dev/data`) against that daemon. It runs beside the installed app. Run `pnpm --filter @10db/desktop sidecar` once first. When `pnpm dev` put the UI on another port than 1420, run the `dev:shell` command it printed: it opens the window on that port, under an identifier of its own, so it runs beside another checkout's window.
- `pnpm dev:window`: the daemon, the UI and that window in one command, on its own data (`.dev/window-data`).
- `pnpm dev:demo`: the same daemon, UI and demo project with no window, for a browser tab. It prints the UI's address
  once the page is ready and needs nothing downloaded, so an agent in a sandbox can use it to see a change.
- `pnpm dev:factory`: the UI with hot reload over your installed 10db; see [Hot-reload the UI over your real 10db](#hot-reload-the-ui-over-your-real-10db).
- 10db's tools in Claude Code, Codex or another MCP client: the installed app adds them to the first two by
  itself; a run from source never does. See [the MCP guide](builder-mcp.md).
- Factory and preview: the installed app runs 10db's tasks on this repo; `pnpm dev` with `dev:shell` or the UI URL it prints only previews the checkout and never runs tasks. While a task holds the checkout, don't hand-edit it; use a worktree in `../10db-worktrees.noindex/`.
- `make live-acceptance`: the manual §1.3 run on a Max subscription.
- `make gate`: every check; prints one summary line with each step's seconds (`GATE PASS format 4s · lint 31s · … (210s)`). Its e2e step needs the WebKit browser that `make setup` installs. It picks free ports for its daemon and UI, so gates in separate worktrees can run at once, beside `pnpm dev`; a port another process takes before the servers bind it fails the run at startup.
- `make check`: the fast check on what you changed.
- `make check-changed`: format, lint, typecheck, tests and drift of the packages your diff touches and their dependents (about a minute and a half for a desktop-only change); it runs the full gate when it can't place a changed file. 10db runs it after each implement step when the project's "Check after each step" setting is `make check-changed`; the ship gate still runs `make gate`.
- `make precheck`: format, lint, typecheck and drift of the same packages, with no tests (what the pre-push hook runs). In a coordinated build, run it before a push and leave the tests to CI on a draft PR.

Working rules for people and agents are in [AGENTS.md](../AGENTS.md); how to contribute is in
[CONTRIBUTING.md](../CONTRIBUTING.md).

## Hot-reload the UI over your real 10db

`pnpm dev:factory` serves your checkout's UI, with hot reload, against the 10db app you have installed: your real
projects and Inbox. It starts no daemon of its own; it talks to the app's.

| When                             | Run                                                              |
| -------------------------------- | ---------------------------------------------------------------- |
| Once, and after each Mac restart | `pnpm dev:factory:enable`, then quit 10db (⌘Q) and open it again |
| Every time                       | `pnpm dev:factory`, then open http://localhost:1420              |
| To turn it off                   | `pnpm dev:factory:disable`, then quit and reopen 10db            |

For the desktop window instead of a browser tab, leave `pnpm dev:factory` running and run
`TENDB_DATA_DIR="$HOME/Library/Application Support/10db" pnpm --filter @10db/desktop dev:shell`.

- It always uses port 1420, which the app's daemon is opted in to. Stop a `pnpm dev` or dev window that holds 1420
  first; one that picked another port can keep running.
- If 10db restarts, the page follows on its own: it reads the new token through the dev server when it reconnects.
- It calls the daemon with the agents' token, since only the installed window holds the one that counts as you. So it
  does just what an agent may (`apps/daemon/src/api/actions/`): approvals, sign-ins and limits answer 403, and there
  are no live updates. What you start, move or remove is real. For the rest of the UI use `pnpm dev`.
- A change that also needs a daemon change can't be previewed this way: the app's daemon is the build you installed, not your checkout.
- `launchctl setenv` lasts until you log out or restart, and every app opened after it inherits the value, Terminal,
  iTerm and editors included, so new shells have `TENDB_DEV_UI_ORIGIN` set too.
- If 10db stops starting after `TENDB_DEV_UI_ORIGIN` was set by hand to anything but a loopback origin, run
  `pnpm dev:factory:disable`, then quit and reopen 10db.

Quitting 10db stops running work, so pick your moment. What the switch allows is in
[the decision](architecture/decisions/2026-10-29-dev-ui-over-the-factory.md).
