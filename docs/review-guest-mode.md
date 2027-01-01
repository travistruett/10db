# Sharing a page of your app

**Status:** built. A link is made in a Workbench page's **Share for Review** dialog, or through the API
(`POST /review-links`). The road it uses is [review-router-setup.md](review-router-setup.md); what it trusts is
[security.md](security.md) ("Review links"), in full in `docs/architecture/03-trust-boundaries.md` §4.15. Why it
works this way is in `docs/architecture/decisions/2026-12-21-a-share-runs-the-projects-own-app-in-a-copy.md`.

A review link opens your app itself, running in a copy of its own on this Mac. The reviewer is already signed in.
They can go through every page, save things, switch to **Select**, click an element or drag a box with the mouse, and send it with a note.

## What the copy is

- **The code** is the page's work as Sign Off would land it, cut as a commit when you press Make Link. Later
  edits need another link.
- **The app** is started by the same command that starts any copy of the project (Settings › App Preview › App
  Commands, or `10db.json`), then signed in with its sign-in command. Once
  **Set Up the App** has worked and its `10db.json` is committed, a project can be shared. Until then Share names the one
  step that is missing and links to it.
- **The data** is whatever that command gives a copy. If it points a copy at your own dev database, so does a share:
  give copies data of their own first (Copies Run Their Own App, in the same card).
- **Other hosts** are out of the running app's reach. Installing packages and setting up may still use the
  project's own hosts.

It keeps running, with what the reviewer saved, until the link ends, and comes back with the same data after 10db
restarts. A link can't be opened while the Mac sleeps.

**Start Over** (on the link's row in Settings › Remote Access, and in the Share dialog) makes the copy again from
the same commit with fresh data. The address and the notes stay; what the reviewer saved goes. It is also how a link
that stopped working comes back, and how an app sign-in that ran out is renewed.

## What to know before you send one

- **Anyone with the link can open it.** Add a password, sent apart from the link, when that matters. The
  reviewer's name is a label on their notes, not a sign-in.
- **They can read the project's code.** The app runs as a development server, which sends its source to the
  browser. With Vite, any file of that commit can be asked for by name. Error text can show folder names of this Mac.
  A Next app also sends React's debug data. The link blanks each value in it, so what the server read and the page
  doesn't show stays here, and so do the names of its fields. How many fields and items there are, which are empty, and
  the server's clock are passed. A project that turned
  Next's separate channel for it off (`experimental.reactDebugChannel: false`), or whose Next has none, has those values
  in the page itself, and the link can't take them out.
- **The app acts as it does for you.** What its server does to services you gave it (a mail sandbox on
  localhost, say) it does for the reviewer too.
- **A page can take a moment the first time**, while the server makes it. The reviewer sees "Getting this page
  ready" and then the page.
- **Live connections of the app** (chat, presence) do not work through a link yet. Neither does an app whose pages
  call a second server on another port: a link carries the one address the start command gives.
- **A save or a data call has four seconds.** One that takes longer fails in the reviewer's browser.
- **Memory decides how many run.** A share takes the memory its app takes. When it doesn't fit, Share or Start Over says so.
  At most three links at once.

## What the door refuses

The door is a process of 10db's between the reviewer and the app. It answers 404 for the development server's own
tools (the open-in-editor and debugger calls, live reload, profilers), source maps, dotfiles, and any file of this
Mac outside the copy. A server error keeps its number and loses its details. The list of tools can't be complete;
the sandbox the app runs in is what stands behind it.

Every page also gets a small script. It is what **Select** picks with, quiets the framework's live reload, which would
otherwise reload the page again and again, and sends the app's calls to its own `localhost` address through the link.

## Browser Hosts

Settings › App Preview › **Shared Copies** lists other sites the app may call from the reviewer's browser. Every
answer carries a second `Content-Security-Policy` that allows the app's own address and these hosts for
`default-src` and `connect-src`, and `form-action 'self'`. A font, image, script or API call to a host you didn't
list is blocked. The policy guards against a careless page; it is not a wall, since a page can still navigate its frame away.

## The adapter

`guestAdapter` (through `PATCH /projects/:id`) says how the app is shown. A field left out takes its default.

| Field           | Values                                                                                                                                                                                 |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `framing`       | `rewrite` (the default): the door replaces `X-Frame-Options` and `frame-ancestors` so the review page can frame the app. `app`: the app itself allows it, or the link fails saying so. |
| `picker`        | `inject` (the default) or `off` (notes are words only).                                                                                                                                |
| `serviceWorker` | `refuse` (the default: a request with `Service-Worker: script` gets 404) or `allow`.                                                                                                   |
| `data`          | Read but without effect: a copy always has its own data.                                                                                                                               |

## Who can make one

Only the 10db window and a paired device can make, restart or end a link; a lane, an MCP session, the dev UI and
a screen's render token can't. Nor can an agent change a project's Browser Hosts or adapter with its skill token
([the decision](architecture/decisions/2026-12-01-the-agent-skill-reaches-only-the-routes-it-names.md)). Create refuses, in
order: a Mac disconnecting, no router connected, no gate sandbox, a task that isn't a page of an open pass, no app a
copy can start, no Allow localhost, the disk under its floor, and three links already open.

## Updating 10db and the router

Update 10db on the Mac before you redeploy the Worker. A newer Worker tells the door's own refusal from the
app's by a mark the door adds (`x-10db-door-refused`); an older door's 401 has no mark, so a newer Worker
passes it to the reviewer as the app's answer instead of fetching a rotated door key again.
