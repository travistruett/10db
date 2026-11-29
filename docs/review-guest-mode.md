# Writing a project's guest mode

**Status:** built in R2a of `docs/superpowers/specs/2026-11-28-10db-review-loop-design.md`: the commands, their
sandbox, the adapter and links made through the API (`POST /review-links`). The Guest Preview settings page and
the Share dialog come with R2b; until then the settings are set through the project's API (below). The road a
link uses is `docs/review-router-setup.md`; what it trusts is `docs/security.md` ("Review links").

A review link shows a reviewer a page's work as Sign Off would land it. 10db makes that commit (the review
commit), checks it out in a worktree of its own under `~/.10db/worktrees/review/<link>/<generation>`, builds it,
serves it on a loopback port and puts it behind the door. Your folder and its dev server are never what a
reviewer sees: the guest is another folder, another port and another process. A project shares a link once it
has a build command, a start command and Allow loopback on.

## The four commands

Each runs under the gate's kernel sandbox in the review worktree, through the same runner as the preview
command. The worktree gets its `node_modules` the way a lane's copy does (the copy template's clone, else a
sandboxed install), never from Your folder.

| Setting                           | Runs                                                                                                   | Network                   | Limit      |
| --------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------- | ---------- |
| `guestBuildCommand`               | once per generation, in its worktree                                                                   | the project's hosts       | 20 minutes |
| `guestStartCommand`               | while the link is live; serves at `TENDB_APP_URL`                                                      | **no hosts**, loopback on | none       |
| `guestLoginCommand` (optional)    | once the server answers; prints the URL or path that signs a browser in                                | as the start command      | 60 s       |
| `guestTeardownCommand` (optional) | when the generation ends, or after its server is lost; drops what the run made                         | as the start command      | 2 minutes  |
| `guestDocker` (a switch)          | (no command): off by default; on, all four commands may use Docker                                     |                           |            |
| `guestBrowserHosts` (a list)      | (no command): hosts the reviewer's browser may call; stored with the link, not yet applied by the door |                           |            |

What each command is run with, beside the sandbox's usual environment (no secret-named variable is passed):

| Variable                    | Value                                                                                                | Given to               |
| --------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------- |
| `TENDB_APP_URL`             | `http://127.0.0.1:<port>`, a free loopback port 10db picked                                          | start and sign-in only |
| `TENDB_GUEST_ID`            | the link's id (`rl_…`)                                                                               | all four               |
| `TENDB_REVIEW_GENERATION`   | the generation's number, from 1                                                                      | all four               |
| `TENDB_REVIEW_SHELL_ORIGIN` | the review shell's origin (`https://` and the link's hostname), the one origin that frames the build | all four               |

The build gets no `TENDB_APP_URL`: its port is picked after it. A build that bakes in its own address must read
it at start instead.

- **Start.** The server must listen on `127.0.0.1` at `TENDB_APP_URL`'s port, and the door sends it
  `Host: 127.0.0.1:<port>`. It is healthy once the link's route answers below 500 within 60 s. An exit while
  serving is restarted within a budget, on the same port when it is free, and signed in again; past the budget
  the link is Broken.
- **Sign-in.** The last line the command prints that is a route of the app, or an `http(s)` URL on
  `TENDB_APP_URL`'s origin, is fetched on the guest's own port, following at most 5 redirects on that origin.
  The cookies it sets become the reviewer's, without `Domain`. It signs the reviewer in as whoever it names:
  the dev login's fictional-user check doesn't apply here. Use an account you are happy to show.
- **Teardown.** Runs once the server is stopped, while the worktree still exists. A failure is logged and passed
  over, so it must be safe to run again and safe to run when nothing was made.
- **Settings are copied at Create.** A link keeps the commands, Docker, hosts and adapter it was made with;
  changing the project's settings changes only the next link.

### The sandbox, and what the settings page says

Nothing in the right column below is forbidden to you. The settings page states it above the commands, in these
words or close to them, and Share for Review repeats the lines that apply:

> Anyone with the link sees and can change whatever this build serves, signed in as whoever the sign-in command
> names. Use data you're happy to show.
>
> The guest server runs sandboxed: it can't reach the internet or read `.env` files. It can reach every server on
> this Mac's localhost, your dev database included, so point it at its own.
>
> (Docker on:) The guest server's network is no longer confined to this Mac. Containers can reach any host.

| Confined by default                                                             | Not confined                                                                              |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| The start, sign-in and teardown commands reach no host off the Mac.             | With `guestDocker` on: nothing about egress is confined.                                  |
| The build and server read no `.env*` file and inherit no secret-named variable. | A key committed in the repository or typed into a guest command.                          |
| The guest is never the live dev server: another folder, port and process.       | **Loopback is all or nothing:** every local server is reachable.                          |
| A server 10db started that listens beyond loopback is stopped within 30 s.      | The seconds before the check; a container's published port; a server working to evade it. |
| (nothing)                                                                       | What the data is, and who the guest is signed in as: your choice.                         |

The bind check reads the listening sockets of the server's process tree once it answers and every 30 s after.
It catches a server that listens on `0.0.0.0` by accident; the kernel itself lets a sandboxed process with
loopback on bind any address, so it is not a wall against one that means to.

## Build-time values without `.env`

A guest build can't read `.env*`. Give its values inline in the command, from a committed file, or from a
`.env.guest.example` template, which the sandbox reads:

```sh
set -a; . ./.env.guest.example; set +a; pnpm build
```

Put only values you would publish in it: it is committed, and the reviewer can see what the build serves.

## The adapter

`guestAdapter` says how the build is previewed. A field left out takes its default, so a project that declares
nothing gets the defaults below.

| Field           | Values                                                                                                                                                                                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `framing`       | `rewrite` (the default): the door replaces `X-Frame-Options` and `frame-ancestors` so the shell can frame the build. `app`: the build itself allows `TENDB_REVIEW_SHELL_ORIGIN` to frame it; a build that refuses it fails its health check with that reason. |
| `picker`        | `inject` (the default) or `off` (text-only notes).                                                                                                                                                                                                            |
| `serviceWorker` | `refuse` (the default: a request with `Service-Worker: script` gets 404) or `allow`.                                                                                                                                                                          |
| `data`          | `perGeneration` (the default: each generation's commands make their own data, keyed by `TENDB_REVIEW_GENERATION`) or `shared` (you state the schema changes are safe for two versions at once).                                                               |

An app that must refuse framing to everyone else says `framing: app` and admits only
`TENDB_REVIEW_SHELL_ORIGIN`. Framing is never changed silently.

## A Next.js app in a review worktree

Measured with Next 16 and the App Router:

- `next build` works in the worktree and writes `.next/` there. `.env` is refused, Next prints "Failed to load env
  from .env" and goes on; source `.env.guest.example` as above instead.
- `next/font/google` fails the build: the sandbox refuses `fonts.googleapis.com` unless the project allows that
  host. Allow it, or self-host the font with `next/font/local`.
- The `@next/swc-*` binary for the Mac must be in the lockfile's install. Without it Next fetches it from
  `registry.npmjs.org`, which a build without that host can't reach.
- The worktree holds its own lockfile, so Next takes it as the workspace root.

A worktree with its install takes about 1.5 GB for 10db's own UI; a link is refused when the disk has under
3 GiB free.

## Setting them until the settings page exists

Through `PATCH /projects/:id` with the UI token (how to reach the daemon is in `docs/knowledge-api.md`,
"Reaching the daemon"). A blank or null command forgets it; the hosts and the adapter are replaced whole.

```sh
BASE="http://127.0.0.1:$(jq .port "$DATA/daemon.json")"
AUTH="Authorization: Bearer $(cat "$DATA/ui-token")"
curl -s -X PATCH -H "$AUTH" -H 'Content-Type: application/json' "$BASE/projects/prj_…" -d '{
  "sandboxLoopback": true,
  "guestBuildCommand": "set -a; . ./.env.guest.example; set +a; pnpm build",
  "guestStartCommand": "pnpm start --hostname 127.0.0.1 --port \"${TENDB_APP_URL##*:}\"",
  "guestLoginCommand": null,
  "guestTeardownCommand": null,
  "guestAdapter": { "framing": "rewrite" }
}'
```

Only the 10db window and a paired device can then make or revoke a link (`POST /review-links`,
`DELETE /review-links/:id`); a lane, an MCP session, the dev UI and a screen's render token can't. Create refuses,
in order: a Mac disconnecting, no router connected, no gate sandbox, a task that isn't a page of an open pass, no
build or start command or no Allow loopback, the disk under its floor, and three links already Creating, Ready
or Broken.

## Updating 10db and the router

Update 10db on the Mac before you redeploy the Worker. A newer Worker tells the door's own refusal from the
app's by a mark the door adds (`x-10db-door-refused`); an older door's 401 has no mark, so a newer Worker
passes it to the reviewer as the app's answer instead of fetching a rotated door key again.
