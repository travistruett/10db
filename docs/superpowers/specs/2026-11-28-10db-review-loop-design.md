# 10db review loop: a reviewer marks up a page's work in progress from one link, and each note comes back with a status

**Status:** 2026-11-28; R1 built (the road: router, shell, tunnel, door, Connect This Mac); R2 to R4 designed.
Where R0 and R1 changed this design, the sections below say what was built. **Sizes:** R0 a spike; R1 to R4 Core. It replaces §1 and §5 to §11
of the review links spec (`2026-11-27-10db-review-links-design.md`); that spec's §2 to §4 (pages over the tailnet)
stand and move to a later goal. Four old sections are carried, with the overrides in "Carried from the old spec"
below. It builds on the Pick on Page spec (`2026-11-25-10db-pick-on-page-design.md`), the
Workbench spec (`2026-11-09-10db-workbench-design.md` §6, §7, §9) and What reaches the builder
(`2026-11-27-what-reaches-the-builder-design.md` §1, §2) and restates none. Research and the builder's rulings,
outside the repo, are in `~/Agents/notes/10db/`: `2026-11-28-review-loop-direction.md`,
`2026-11-28-review-loop-first-principles.md`, `2026-11-28-review-loop-second-opinions.md`,
`2026-11-28-review-router-hosting.md` and `2026-11-28-review-loop-competitors.md`.

## Brief

**What changes for you.** In a Workbench page, **Share for Review…** takes a reviewer (a person you already ask,
or a typed name such as "Mark"), a route, an expiry (1 hour, 1 day, 7 days or 30 days) and an optional password.
Who handles the notes, you or an agent that triages them, and "Mark decides on this page" come with triage (R4).
10db builds the
page's work in the sandbox and gives you one link. The link **follows the page**: each time one of your turns
ends, it rebuilds, and Mark's tab says "New version". With triage on, clear fixes (a typo, a broken layout) go to
the page's agent, and anything that is yours (product and taste, a one-way door, a promise) becomes one card. A
version that holds a fix Mark's notes drove **never goes live until you press Publish** ("3 fixes ready for
Mark").

**What changes for Mark.** He opens the link in any browser: no install, no account. He clicks what he means,
types a note in a side panel and presses Send. Later, on the same link, each note shows "Done in version 4",
"Travis is deciding" or "Not doing this one". When your Mac is asleep he sees his notes and their statuses, and a
Send still lands.

**No Tailscale.** Mark's path is browser → Cloudflare (a Worker, a Durable Object and the review shell) →
`cloudflared`, which your Mac dials out with → the door → the preview. It works on a Mac with Tailscale not
installed, and nothing is opened on your network. Tailscale stays only for your own devices (the phone Inbox, a
laptop as a window onto the Studio, pages over the tailnet). The one overlap: a link made from a laptop pointed at
a Studio reaches the Studio's API over the tailnet, the Studio goal's plumbing.

**What it buys.** The loop no product has (competitors note): work in progress from your machine, a reviewer with
no account, notes that reach an agent, and a status for each note on the same link. Cost: a domain (about $10 to
$15 a year, unverified) and $0 a month on Cloudflare's free plan for one builder, if R0 finds its CPU limit is
enough; $5 a month if not.

**What could go wrong, and how we'd know.**

- **A leaked link with triage on lets a stranger write text an agent reads.** The agent can't read secrets or
  touch `main`. It can change what the preview shows, so nothing it changes is shown until you Publish, and the
  card lists the files. Triage runs in shadow for a week first: it logs what it would do and every note still
  comes to you.
- **The preview can reach every server on your Mac's localhost,** as any sandboxed run with loopback on can. The
  earlier claim "no path to the Mac's other services" was wrong and is withdrawn (§6).
- **Cloudflare, and the router, see preview traffic in the clear.** A router that is broken into can read live
  previews and forge notes. It cannot reach 10db's API, database, tokens or source, or widen a link.
- **A slow page reads as asleep.** The router waits 4 s for the preview to start answering, then shows the asleep
  page and tries again.
- **`cloudflared`, a Worker fetching through it, and framing a real app are unproven.** R0, a spike, settles them
  before anything is built. If one of its first four checks fails, the run stops and reports.

**Calls you might disagree with** (each with its cost if wrong).

1. **Publish gates only what a reviewer's notes drove.** Your own turns go live when they end, except while a
   reviewer-driven fix waits for Publish: your later turns on that page are built on it and wait too. Cost: Mark
   sees a turn of yours you'd have held; a per-link "hold every version" switch is small.
2. **Sign Off doesn't publish.** A page signed off with an unpublished reviewer-driven turn lands as usual, and
   every link of that pass stays held until you press Publish once. Cost: one more click.
3. **Triage acts only on an open, unsigned page, between turns, and never on shared code.** Any other note
   comes to you. Cost: more cards; the other way an agent reopens finished work or changes code other pages use.
4. **Each new version starts with fresh data by default,** so what Mark typed into the app is gone after "New
   version" unless the project declares its data safe to share.
5. **Triage on a project that runs on an API key or Bedrock needs a Decisions account** (its own account can be
   one). Without it the link is handled by you, and the dialog says so.
6. **Cloudflare only, in an account of its own,** apart from the one that holds `10db.app`, because a tunnel
   token is account-wide. Self-hosting means your own Cloudflare account. Cost: about 300 lines for a Node host.
7. **If R0 fails, nothing switches to the Fly relay by itself.** That spends money, which is your call.
8. **R1 alone shows you nothing new** (the road: router, shell, tunnel, door), and R2 is split in two. Tonight's
   run covers R0, R1 and R2a. The shell's four screens get a plain look in R1 and reach you as screenshots in
   the morning, before R2b builds on them.

Four smaller calls are listed under §1.

**Needed from you,** before tonight's run:

- a reply to this brief;
- a Cloudflare account used for nothing else;
- the preview domain bought into it (`10db.page` unless taken);
- an API token in the login Keychain (service `cloudflare-review`, account `api-token`) with Account Workers
  Scripts Edit, Account Cloudflare Tunnel Edit, Zone DNS Edit and Zone Workers Routes Edit on the preview zone;
- the account id.

In the morning: close the laptop's lid with a link open, and open one in real Safari (R0's two checks that need
hands); look at the shell's screenshots; and make the narrow router token (tunnels and the preview zone's DNS
only), then revoke tonight's. Before R2b: a guest mode for the first project you share, and a
look at the Share dialog's and the Feedback card's mock-ups.

---

The rest is for agents.

## Builder's cut

| #     | Milestone                                                                                                                                                              | Size | Rough code   | Cut                                 |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------ | ----------------------------------- |
| R0    | **Spike:** a throwaway router, `cloudflared` and door on the real free plan and under miniflare, in front of a stand-in app and one real app                           | Feature | throwaway | needed; settles §10's first eight   |
| R1    | **The road:** the router (Worker and Durable Object), the review shell, the pinned `cloudflared`, the door, Connect This Mac in Settings                               | Core | ~2,100 lines | needed                              |
| R2a   | **Links on the Mac:** link rows and routes, the review commit, the guest build and server, the mailbox pull and acknowledgements                                        | Core | ~1,300 lines | needed                              |
| R2b   | **Share a page; notes land as a card:** the picker's browser build, the Feedback card, crops, the Share for Review dialog and the links list                           | Core | ~1,000 lines | needed; after the mock-ups          |
| R3    | **The link follows the page, and Mark sees statuses:** rebuild at turn end, generations, the version pill, the status list, the asleep page, the builder's reply       | Core | ~900 lines   | needed                              |
| R4    | **Triage and Publish:** `review_note` in shadow then acting, the link's mode, "Mark decides", held generations, the Publish card, the caps                             | Core | ~1,000 lines | needed; acts after a week of shadow |
| Later | A Node host; hosted sign-up and billing; email one-time code; an automatic-publish switch; an isolated preview; agent-drafted replies; in-page crops; a link on a plain branch | | | cut                                 |

Line counts are before tests. Each plan is written once its predecessor has merged. Core because each touches an
internet-facing check, a sandbox, worktrees, a migration or untrusted input.

### R0 and the first unattended run

The first run (Claude Code sessions, not 10db lanes) covers R0, R1 and R2a.

- **The hand-over** is the brief's list. The run deploys with that token, reads it from the Keychain only to
  deploy, and removes it from the Mac once the builder has revoked it. It is the one exception to "the Mac
  never holds a Cloudflare API token". The Worker's own secret should be a narrow token (tunnels and the preview
  zone's DNS only); until the builder makes one in the morning the Worker holds the wide one, and Test shows a
  warning for as long as it does. The setup guide has the builder make the narrow token first and never offers
  the wide one as the Worker's secret.
- **The stop rule.** R0 failing any of §10's unknowns 1 to 4 ends the run with a report. Nothing is built on a
  failed check, and nothing switches to the Fly relay.
- **Waiting for hands.** Closing the lid (unknown 4's timing) and real Safari (unknown 6) need the builder. R1
  assumes the documented behaviour (a tunnel with no connector answers Cloudflare's error at once; a same-site
  frame keeps its cookies) and the morning check confirms or reopens it.
- **Mock-ups.** The shell's four screens (sign-in, notes, new version, asleep) are built in R1 with a plain,
  working look, a choice that is cheap to change, and shown to the builder as screenshots of the running shell
  before R2b builds on them. The Share dialog's and the Feedback card's mock-ups come before R2b.
- R1 adds `router` to the commit scopes (`commitlint.config.js`, `AGENTS.md`).

### Carried from the old spec

| Old section                    | Carried as written                                                         | Overridden here                                                                                                   |
| ------------------------------ | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| §3.2 the picker's browser build | the second build, the spike's fixes, 8 picks                               | its channel is `postMessage` to the shell; no Send and no pill; the door serves `/__10db/picker.js` on the app's origin from its own folder |
| §5.3 the crops                 | the Mac takes them; a reviewer sends text only                             | no outbox folder: notes come from the mailbox (§4.1); a fresh profile; the note's generation                      |
| §5.4 the guest build           | the commands, their sandbox, the bind check, the settings text (the builder's exact words, under Settings › App Preview › Review Builds) and table | a worktree per generation at the review commit; `guestAdapter`; three live links, not three servers; "the guest door" is §2.4's door |
| §5.7 the card                  | the Feedback card, Make Task, Open in Workbench, Dismiss, the fence        | triage's notes, Do It and Not Doing (§4.3); the Publish card (§4.4); the card closes when its notes are sent (§4.2) |

Everything else in the old spec's §1 and §5 to §11 is replaced.

## 1. Decisions

| #   | Decision                                                                                                                                                                                             | Record                                                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| V1  | **A router on Cloudflare is the front door and mailbox.** It holds hashes, notes and statuses: no code, no builder token, no model.                                                                   | `decisions/2026-11-28-reviewers-reach-a-preview-through-a-router-on-cloudflare-and-a-door-that-takes-only-signed-requests.md`                   |
| V2  | **No tunnel protocol of 10db's own.** A pinned `cloudflared` that 10db runs dials out; the router mints its tunnel. It ends at a door on a Unix socket that refuses a request the Worker didn't sign. | the same                                                                                                                                       |
| V3  | **The review shell has its own origin and frames the app.** Sign-in, notes, Send and statuses are the shell's; the picker in the app only reports selections.                                         | `decisions/2026-11-28-the-review-shell-has-its-own-origin-and-frames-the-app.md`                                                               |
| V4  | **A link follows a page's kept work, one generation at a time.** The build is still a production build under the gate's sandbox.                                                                      | `decisions/2026-11-28-a-review-link-follows-a-pages-kept-work-one-generation-at-a-time.md`                                                     |
| V5  | **Notes are untrusted data. With triage on they may reach the page's agent; nothing reviewer-driven goes live without the builder's Publish.**                                                        | `decisions/2026-11-28-a-reviewers-notes-may-reach-an-agent-when-triage-is-on-and-nothing-reviewer-driven-goes-live-without-publish.md`         |
| V6  | **Only the builder's own clients create, extend, publish, rebuild or revoke a link.** No lane, 10db-run session, MCP tool or router call can.                                                         | the old spec's L7, kept                                                                                                                        |
| V7  | **A link's mode, limits and expiry live on the Mac** and are enforced there again. The router is told hashes and display names.                                                                       | V1's record                                                                                                                                    |

**Smaller calls,** cheap to change. The first four are the builder's to overrule:

- A fix waiting for Publish reads "Being worked on" to Mark. Cost: he can't tell the builder is the wait.
- Statuses are a fixed list written by code; a reply in words is the builder's to type. Cost: "Not doing this
  one" has no reason until they write one.
- The first triage card has no proposed change: the note, the crop, why it is the builder's, Do It and Not Doing.
- When the page leaves its pass, the link stops following and serves its last version until it expires.

- The picker tag is added to HTML by the door, not by the Worker, which streams bytes and holds no body.
- The secret is in the URL fragment, so it is in no log, `Referer` or history sync. The address is **kept** in
  10db's database with the link's row, and Copy Link shows it again until the link ends. Why: a lane or the gate
  can't read the data directory, so a kept address is not a secret a lane could take; the router keeps only the
  hash; New Link and End All end an address on this Mac at once, before the router is told. Cost: a copied
  database or backup holds working links until they expire (at most 30 days); End All ends them
  (`decisions/2026-11-29-a-review-links-address-is-kept-in-10dbs-database.md`).
- No device cap, and no list of a link's sessions: End Sessions ends every session of one link (its epoch goes
  up) and End All revokes every link.
- Triage asks the judge once per Send, so a plan-only project spends one short session.

## 2. Components and what each holds

```
Mark's browser
  ├─ https://<label>.<domain>       the review shell ─┐
  └─ https://app-<label>.<domain>   the framed app ───┤
                                                      ▼
                Worker ── Durable Object (one per Mac: links, sessions, notes, statuses)
                  │ signed fetch to https://t-<install>.<domain>
                  ▼
             Cloudflare's edge ◄── cloudflared (dials out from the Mac)
                                        │ unix socket
                                        ▼
                                     the door ── 127.0.0.1:<port> ── guest server (one per generation)
                                        ▲ table file, stdout
              daemon ───────────────────┘
                └─ HTTPS to control.<domain>: links, mail, statuses
```

**No part of this uses Tailscale.** The reviewer's path is the one drawn, and the Mac's two connections
(`cloudflared` and the daemon's control calls) are outbound HTTPS. The builder's own devices keep reaching 10db
over the tailnet (`decisions/2026-11-25-a-shared-mac-answers-on-its-tailnet-address.md`); a laptop pointed at a
Studio calls the Studio's link routes that way.

### 2.1 The router (`apps/router`, new: a Worker and one SQLite-backed Durable Object per install)

- **Holds,** per install: a control-token hash, the door key (§2.4), the tunnel's id and hostname. Per link: the
  label, the secret's SHA-256, a password hash and salt (PBKDF2-SHA-256, 100,000 iterations), expiry, the live
  generation's number, display names. Per session: an id, when it was made and last seen, the generation it
  views. Per note: its JSON, the generation it was made on, received time, status.
- **Never holds:** a link's secret or password in the clear, a 10db token, source, a model key. Preview bytes
  pass through the Worker and are stored nowhere. One Worker secret is a Cloudflare API token scoped to tunnels
  and to the preview zone's DNS, used only to create and delete an install's tunnel.
- **Labels are signed.** A label is `<install, 8><link, 10><tag, 8>` in lowercase base32; the tag is an HMAC of
  the first 18 characters under a Worker secret (`LABEL_KEY`). The Worker checks it before it touches a Durable
  Object, so a scanner can't make objects. The Mac's control token carries a tag the same way, under the same
  key: 16 base32 characters, a label's 8. Any other host gets one page, "This link has ended".
- **The Worker is the only thing that reads preview bytes, and it keeps none.** For an app host it checks the
  label, then the session token in the cookie (an HMAC over link, epoch, session, generation and a 15-minute
  expiry, checked with no storage read), signs the request (§2.4) and streams the tunnel's answer. The Durable Object is
  asked only to enter, refresh a token, take a Send, and answer state. No socket to it stays open.
- **Hosts:** `<label>.<domain>` (the shell), `app-<label>.<domain>` (the app), `t-<install>.<domain>` (the
  tunnel's public name), `control.<domain>` (the Mac). **As built:** the Worker has one route, `*.<domain>/*`,
  over two proxied records, `*` and `control` (`AAAA 100::`), and the route takes `t-*` too: R0 found a
  `t-*.<domain>/*` pattern refused and an exact no-Worker route letting an outside request reach the door past
  the router. So an unsigned request to the tunnel's name is answered "This link has ended" by the Worker and
  never reaches the Mac. The Worker's own fetch of that name, on its own zone, goes to the origin (the tunnel)
  and skips its route; a Durable Object's fetch does not (it comes back to the route), so only the Worker
  fetches the tunnel. Each `t-<install>` is its own proxied CNAME, made at Connect; for up to tens of seconds
  after, Cloudflare's edge can answer that name with a fast 522, most likely from the `*` record, so Test right
  after Connect can read as `tunnel_down` (§10, row 3).

### 2.2 The review shell (served by the Worker at `<label>.<domain>`)

A small static page and script, about 450 lines, with no framework.

- **Holds:** the session cookie (`__Host-tendb-review`; `HttpOnly; Secure; SameSite=Strict; Path=/`), and in
  memory the picks and the note being typed.
- **Does:** reads the secret from the fragment and clears it; asks for the password; frames the app; shows a
  side panel with the notes, **Send to <builder's name>**, each sent note's status and the version pill; shows
  the asleep page.
- **Its policy:** `default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-src
  https://app-<label>.<domain>; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`.
- **Two origins, one site.** The app must not share the shell's origin, so its scripts can't read the shell or
  post as Mark. It must share the shell's site, or Safari treats the app's own cookies as third-party and the
  app's sign-in breaks inside the frame. So both are first-level names under one registrable domain that is
  not `10db.app`.
- **The frame is sandboxed** with `allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads` and
  no `allow-top-navigation`, so the app can't replace the shell.
- **The app gets its own cookies, through the door.** After sign-in the shell loads the frame at
  `https://app-<label>.<domain>/__10db/open?t=<ticket>`. The Worker spends the one-use ticket and forwards the
  request, signed, to the door. The door answers a redirect to the route that sets that generation's sign-in
  cookies (from `guestLoginCommand`, host-only), and the Worker adds `__Host-tendb-preview` (`HttpOnly`, the
  session token). Reload to a new generation goes through `open` again, so Mark gets the new generation's
  sign-in. The app's scripts can use the session cookie only to load the app.

### 2.3 `cloudflared` (`apps/daemon/src/review-tunnel/`)

- A `PinnedRelease` (`environment/agent-pins.ts`), fetched and checked as the pictures browser is, run with
  `--no-autoupdate` as the daemon's own child while a link is live, in a ledger, restarted with backoff. No
  launchd service.
- **It runs under a sandbox profile whose only local destination is the door's socket.** **As built** (R0
  item 1, `review-tunnel/profile.ts`): a raw `sandbox-exec` profile of its own, not `LaneSandboxSettings`,
  because srt's proxy can't carry `cloudflared`'s edge link and Seatbelt names no host but `localhost` or `*`.
  It allows the door's socket, outbound TCP to **any host on port 7844**, then denies every `localhost` address
  (the later deny wins, which also covers the Mac's own LAN address), and allows its metrics listener's local
  inbound; no UDP, no Mach service, no read under home but its copy, the socket and the token file. It runs
  `--protocol http2 --edge-ip-version 4` with two `--edge <ip>:7844` the daemon resolved outside the sandbox and
  checked against Cloudflare's published ranges (QUIC never answered under the profile, and its own resolver
  would need UDP 53). So a device on any network the Mac is on that listens on 7844 stays reachable by a
  repointed tunnel; `docs/security.md` says so, and a forwarder outside the sandbox is the follow-up. So whatever ingress Cloudflare's side sends
  it, a tunnel can reach nothing on the Mac or its network but the door. **The ship rule:** R0 proves this with
  the hostile case, the ingress pointed from Cloudflare's side at two targets, and both requests must fail: a
  loopback port, and an address on the home network. If R0 can't prove both, R1 does not ship `cloudflared` and
  the run stops with a report; with only loopback proven it is the builder's call. This is the check most likely
  to fail: Seatbelt may not be able to deny address ranges, and `cloudflared`'s connection to the edge may not
  pass the sandbox's proxy allowlist.
- The router creates the tunnel and its DNS name through Cloudflare's API and hands the Mac the tunnel's
  credentials once, at Connect This Mac. The Mac never holds a Cloudflare API token, but for the first run's
  deploy token, which is removed after the deploy. The credentials go in the
  login Keychain (`environment/keychain.ts`) and reach the child as a 0600 file passed with `--token-file`,
  never its environment, which a sandboxed command can read (§10, row 10); `~/.cloudflared` and the tunnel's
  folder are protected reads.
- **Connect This Mac** (Settings › Remote Access › Review links) takes the router's address and the setup key
  its deploy printed. The daemon calls `POST /installs` on `control.<domain>` with that key and gets its install
  id, a control token and the tunnel's credentials; it then sends the door key. The setup key makes installs and
  nothing else.
- **No ingress is written on the Mac** (R0 item 7): a Cloudflare-side configuration replaces a local one. The
  router writes the one rule, `t-<install>` to `unix:<door socket>`, then `http_status:404`. Whoever can write
  the tunnel's configuration can repoint `cloudflared`, so the profile above, not the configuration, is the
  boundary.
- **A dedicated Cloudflare account.** A token that can edit tunnels can edit every tunnel in its account, so
  the router's account holds nothing else: not `10db.app`, not another product. The setup guide requires it.

### 2.4 The door (`apps/daemon/src/review-door/`)

A second Node entry point bundled beside the daemon (`srt.mjs` is the precedent): about 450 lines, `node:http`
and zod.

- **Listens on a Unix socket** in `~/.10db/review-door/` (0600), never a port. A sandboxed run reaches only the
  Unix sockets its profile lists, so a lane with loopback on can't knock on it. The folder is a protected read
  for every other run.
- **Before any signature is checked:** at most 256 connections, 10 s for a request's headers, 64 KB of headers.
- **Holds:** the table the daemon wrote (labels, each generation's loopback port, expiry, state, quotas left,
  the adapter, the sign-in cookies) and the door key. No token for the daemon, no database.
- **Refuses any request without a valid signature:** `X-10db-Door: v1,<unix seconds>,<hmac>`, an
  HMAC-SHA-256 under the door key over the version, time, method, label, epoch, path with query, generation
  and session id; the time must be within 60 s, and the link's epoch must be the table's. A signed request can be
  replayed for those 60 s by whoever sees it between the Worker and the door, which is Cloudflare. The daemon
  makes the key (32 random bytes) at Connect and sends it to the router once; it rotates on its own, apart from
  every other token. A stolen door key lets its holder reach live guest servers through the tunnel's name until
  it is rotated, and nothing else.
- **Fixed destinations only.** A label maps to a registered server instance in the table. No port, host or URL
  from a request is ever used. It follows no redirect, refuses absolute-form targets and `CONNECT`, pins `Host`
  to the instance's, and strips hop-by-hop headers, `X-Forwarded-*`, `Cf-*`, `X-10db-Door` and the review
  cookies. Only Live and Draining generations are in the table; a Held one never is.
- **The preview adapter** (§3.4) is applied here (R1 builds the framing headers, the service-worker refusal and
  the two fixed headers; the picker's tag comes with its browser build in R2b): the picker tag first in `<head>` of an HTML answer (with the
  page's nonce when it has one), `Accept-Encoding` removed on document requests only, non-HTML untouched, the
  framing headers, service-worker scripts refused unless the project allows them. Every answer gets
  `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex`.
- **Enforces on the Mac what the router also enforces:** expiry, the link's state, at most 64 connections a
  link (no WebSockets in the first version: `cloudflared` can't upgrade to a Unix socket, so the door answers an
  `Upgrade` with 501, `decisions/2026-11-28-the-review-door-takes-no-websocket-in-the-first-version.md`), a byte quota a link a day (2 GB unless changed). A link that leaves the table has its open
  streams ended before Revoke answers.
- **Takes one other signed request,** `POST /__10db/mail`: it writes one line to stdout, which the daemon reads
  as "pull now". It never calls the daemon.
- It runs under the gate's sandbox (srt and Seatbelt): the runner takes a process whose folder isn't a
  project's (§10, row 9, settled by R1's first card), reading only its folder, node and its own program.

### 2.5 The daemon's modules

| Module            | Holds and does                                                                                                                                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `review-links/`   | the link rows and routes (V6); the control client (the control token is in the Keychain); the door's table; the mailbox pull; the status outbox                                                                    |
| `review-preview/` | the review commit (§3.3); a worktree, build and server per generation, under the old spec's §5.4 rules (`rules: []`, no hosts, the bind check, the settings text); promotion and draining; the one build at a time |
| `review-triage/`  | the `review_note` question, its pure reading, the message to the page's agent, the outcome read (§4.3)                                                                                                            |
| `review-tunnel/`  | §2.3                                                                                                                                                                                                              |
| `inbox/`          | `InboxKind.Feedback`, with its declared deciders (§4.2, §4.4)                                                                                                                                                     |
| `pictures/`       | the crop of each pick, taken by the Mac (the old spec's §5.3, with §4.1's limits)                                                                                                                                 |

## 3. Links and generations

### 3.1 Share

Share for Review, the last item of a Workbench page's Mark Up Page menu, takes a reviewer (a person the
builder already asks, or a typed name), a route, an expiry (**1 hour, 1 day, 7 days or 30 days**) and an
optional password. **Who handles notes** and **Mark decides on this page** are R4's, with triage; until then the
builder handles every note. While the copy builds, the dialog shows four plain steps (copied, building,
starting, checking) and can be closed; Share on a page whose link is still building opens that build. The
daemon:

1. refuses first, saying which, in order: Disconnect running, no router connected, no gate sandbox, a page
   outside an open pass, a project without guest commands or Allow loopback, a disk under its floor, three
   links already Creating, Ready or Broken (a typed stakeholder that names no one is a 404);
2. makes a 256-bit secret and sends the router its hash, the password's hash and salt, the expiry and the names
   (`POST /links`; a refusal leaves no row); the router answers the signed label; one write stores the row,
   with the address (`review_links.url`);
3. makes the review commit (folding the builder's hand edits, `pass/hand-edits.ts`), builds generation 1 and
   starts its server;
4. writes the door's table and tells the router generation 1 is live;
5. **checks the road:** it asks the router (`POST /links/<label>/check`) to make one signed request through the
   tunnel to the door's `/__10db/hello` for this label, and is Ready only when that answers. Then the dialog
   shows `https://<label>.<domain>/#<secret>` with Copy; Copy Link on the list shows it again.

Expiry never passes 30 days from the link's creation. **Extend 7 Days** moves it to 7 days from today, never
earlier than it already is and never past 30 days after the link was made (`extendedExpiry`).

Settings › Remote Access › Review links has **Test**, which runs the same check and shows the clock difference
between the router and the Mac; over 30 s is a warning, since a signature is good for 60. It also warns while
the Worker's secret is a token wider than tunnels and the preview zone's DNS.

### 3.2 Open, select and send

- **Open.** The shell posts the secret, and the password if the link has one, to `POST /__10db/enter` as JSON.
  The Worker requires the shell's exact `Origin` and a JSON content type. The Durable Object compares the
  secret's hash first, in constant time, and only then hashes the password. Wrong passwords earn a growing
  `Retry-After`, at most 30 s per link, never a lockout. A session row is made and both cookies are set (§2.2).
- **Select.** The picker in the app is the old spec's §3.2 browser build with one change: its channel is
  `postMessage` to the shell's origin, and it has no Send. It reports each selection (selector, text, tag, box,
  route, viewport) and each client-side route change. The shell takes messages only from the frame's window and
  origin, and treats them as the page's claims, not Mark's.
- **Write and Send.** Mark types in the shell's panel. A note may have no selection (text-only), which is also
  what he gets on a page the picker can't enter. Send posts `{ v, sendId, notes, sentAt }` to `POST
  /__10db/notes` on the shell's origin: exact `Origin`, JSON content type, the session cookie. `sendId` is made by
  the shell, so a retried Send is stored once. Limits: 8 notes and 64 KB a Send, 10 Sends an hour and 50 in all
  per link, counted by the router and again by the Mac.

### 3.3 Which ref a link follows

A page's work in progress is not on a branch. At each turn's end `keepTurnWork` (`pass/kept-work.ts`, through `Git.keepWork`) keeps it as an unsigned commit at
`refs/10db/passes/<pass>/<task>`. That commit's tree is the pass branch's tip, as it was at that keep, plus this
page's files. It lacks a change the page made in a shared area, which is kept on the pass's shared chain
(`refs/10db/passes/<pass>/shared`) until sign-off lands it, and it goes stale when another page's sign-off moves
the tip.

**A link follows the page, and builds the review commit:** what Sign Off would put on the pass's branch for this
page now.

| The page is                                  | The review commit's tree                                                                              |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| in an open pass, with no kept commit yet     | the pass branch's tip                                                                                 |
| in an open pass, not signed off              | the pass branch's tip now, with the page's files as its kept commit has them and the files of each unlanded shared change it needs (`sharedNeeded`) laid on |
| signed off, pass still open                  | the pass branch's tip                                                                                 |
| out of its pass (closed, taken out, discarded, abandoned) | none: the link stops following and serves its last live generation                       |

The review commit is unsigned, never pushed, and kept at `refs/10db/review/<link>/<generation>` by a new git
primitive beside `keepWork` (private index, compare-and-swap, under the repo lock), so a later keep can't let
git collect a commit a worktree is built from. Other pages' unsigned work is not in it: the link shows this
page. The refs go when the link ends. A needed shared change whose hold is still open in another page's turn
makes the build wait for that turn's end, as a sign-off does.

### 3.4 The preview adapter

A project's guest mode is the old spec's §5.4 settings (`guestBuildCommand`, `guestStartCommand`,
`guestTeardownCommand`, `guestLoginCommand`, `guestDocker`, `guestBrowserHosts`) plus one declared object,
`guestAdapter`, shown in Settings › App Preview › Review Builds:

| Field           | Values                                                                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `framing`       | `app`: the guest build itself allows `TENDB_REVIEW_SHELL_ORIGIN` to frame it. `rewrite`: the door replaces `X-Frame-Options` and `frame-ancestors` on its answers.   |
| `picker`        | `inject` (the default) or `off` (text-only notes). A page whose policy allows neither a same-origin script nor a nonce gets no picker, and the shell says so.        |
| `serviceWorker` | `refuse` (the default: a request with `Service-Worker: script` gets 404) or `allow`.                                                                                 |
| `data`          | `perGeneration` (the default: each generation's commands get `TENDB_REVIEW_GENERATION` and make their own data) or `shared` (the project states its schema changes are safe for two versions at once). |

Framing is never changed silently: a build that sends `frame-ancestors 'none'` with `framing: app` fails its
health check with that reason. The picker's DOM code uses `textContent` and constructed nodes only, so it runs
under Trusted Types.

### 3.5 Rebuild and generations

A generation is one build of one review commit, with its own worktree, port and server. Mark sees its number
("Version 4").

- **Trigger:** the end of a turn of the page that made a new kept commit, a hand-edit fold, a sign-off (of this
  page, or of another that moves the tip) or Rebuild. Never a raw ref move. Publish builds nothing: it promotes
  a generation that is already built.
- **Budget:** one guest build at a time on the Mac; a newer commit replaces a queued one for the same link; at
  most three live links.
- **Promotion:** the server must answer the link's route below 500 within 60 s and pass the bind check. Then the
  door's table and the router get the new number. The old generation keeps serving requests signed for it until
  its session tokens lapse or are refreshed (at most 15 minutes), then stops.
- **Held, decided by turn rows, never by git ancestry.** Each generation records the page's last settled turn
  (`through_turn`). It is Held when a reviewer-driven turn (§4.3) with no `published_at` has its work in the
  tree: a turn of its own page up to `through_turn`, or any turn of a page of the pass that has been signed off
  (its work is in the tip). A Held generation is built and checked but not promoted, and is never in the door's
  table. Only the newest is kept. The builder's own later turns on the page stack behind it.
- **Sign Off doesn't publish.** Signing off a page with an unpublished reviewer-driven turn lands it as usual;
  the generation built from the new tip is Held, on this link and on every other link of the pass, until Publish.
- **One Publish covers the pass.** `published_at` is on the turn, so publishing it on one link frees every link
  that was held only by it. Any link of the pass can publish a turn whose own link has ended.
- **Publish never promotes a generation whose server isn't answering.** It is health-checked again first; a
  failure answers 409 and queues a rebuild.
- A reviewer-driven turn changes no shared area (§4.3), so no shared change ever carries its work to another
  page unseen.
- Mark's open shell asks `GET /__10db/state` every 30 s while visible and shows "New version: Reload". Reload
  refreshes the token to the new generation.

| Generation | Event                                              | Then                                                                    |
| ---------- | -------------------------------------------------- | ----------------------------------------------------------------------- |
| Queued     | its turn comes                                     | Building                                                                |
| Queued     | a newer commit for the link                        | Skipped                                                                 |
| Building   | the build, start or health check fails; 20 minutes | Failed, with the output's tail; the live one keeps serving; one notice  |
| Building   | the daemon restarts                                | Queued again                                                            |
| Building   | healthy, and nothing reviewer-driven unpublished   | Live; the one before is Draining                                        |
| Building   | healthy, with a reviewer-driven turn unpublished   | Held; an older Held is stopped and removed                              |
| Held       | a newer commit for the link is built               | the newer one is Held; this one is stopped and removed; the card is refreshed |
| Held       | every note on its card is declined                 | still Held: the changes are in the page. The card says so, with Publish; the builder tells the page to undo them |
| Held       | Publish, naming this generation and its turns      | Live; its notes turn `done`                                             |
| Held       | Publish, naming an older one or other turns        | 409; the card is refreshed with what is held now                        |
| Held       | its last unpublished turn is published on another link | promoted, after the health check                                    |
| Held       | the daemon restarts                                | its server starts again; still Held, and still out of the door's table  |
| Held       | its server exits                                   | restarted within the restart budget; past it, removed, and Publish rebuilds first |
| Held       | the link ends                                      | stopped and removed; its turns stay unpublished for the pass's other links |
| Held       | the page leaves its pass                           | stays Held; Publish still promotes it; nothing newer is built           |
| Queued     | a shared change it needs is held open in another page's turn | waits for that turn's end                                     |
| Live       | its server exits, or the bind check fails          | restarted at most 3 times in 10 minutes (`restart-budget.ts`), then the link is Broken |
| Live       | the daemon restarts                                | the ledger ends the old server; it starts again; sessions still work    |
| Draining   | no token for it is valid, or 15 minutes            | stopped; teardown runs; its worktree and ref are removed                |

### 3.6 Link states

| Link                  | Event                                              | Then                                                                                                     | Mark sees                     |
| --------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------- |
| Creating              | the router has it and generation 1 is Live         | Ready; the dialog shows the link                                                                         | (no link yet)                 |
| Creating              | generation 1 is Held                               | the dialog shows Publish, with the turns and files; the link is shown once it is Live                    | (no link yet)                 |
| Creating              | the router can't be reached, or generation 1 fails | Failed, with the reason; ended after 24 hours without Rebuild                                            | "Not available right now"     |
| Ready                 | the page leaves its pass                           | Ready, not following; its row says so                                                                    | no change                     |
| Ready                 | its generation can't be kept up                    | Broken; one notice; Rebuild                                                                              | "Not available right now"     |
| Ready, Broken, Failed | Rebuild                                            | a new generation from the page's review commit now                                                       | "New version", when Live      |
| any live              | New Link                                           | a new secret and address, and the epoch goes up in the door's table and at the router; the door refuses every older token at once | the sign-in page, then "This link has ended" at the old address |
| any live              | End Sessions                                       | this link's epoch goes up in the door's table and at the router: every session of the link ends (there is no list of sessions) | the sign-in page |
| any live              | End All                                            | every link is revoked (Ended, as Revoke)                                                                 | "This link has ended"         |
| any live              | Extend 7 Days                                      | the expiry moves per `extendedExpiry`; a move of nothing writes nothing                                  | no change                     |
| any live              | the Mac sleeps or 10db stops                       | unchanged on the Mac; the router answers the asleep page                                                 | his notes and their statuses  |
| any live              | expiry, Revoke, or the project is removed          | Ended: out of the door's table first (streams close), then the router is told, retried until it answers; servers stopped, teardown run, worktrees and refs removed | "This link has ended"         |
| Ended                 | notes at the router not yet pulled                 | pulled and acknowledged before the router deletes them                                                   | "This link has ended"         |

New Link, End Sessions and Extend change this Mac first (one write, then the door's table), then tell the router
(`PUT /links/<label>`). If the router can't be told, the action says so: the old address is already dead here,
the change is kept as owed, and 10db tells the router again when the road next comes up (each minute while
owed, and at each tunnel start). Until then a reviewer sees the sign-in page. A link that turns Broken raises one
notice, keyed by the link ("The review link for <page> stopped: <why>. Share it again."); Rebuild stays out of
the menu until R3, so a Broken link is shared again.

Expiry is checked by the router and by the door, each on its own clock. No link can be made or revoked while the
Mac is off; expiry still runs.

## 4. Notes

### 4.1 Push, pull and crops

- **Push.** The Durable Object stores a Send's notes as `sent`, each with a stable id, then makes one signed
  `POST /__10db/mail` through the tunnel with a 4 s limit. It is a hint: nothing depends on it arriving.
- **Pull.** On that hint, when the tunnel connects, and every 15 minutes, the daemon calls `GET /mail` on
  `control.<domain>` with its control token, and **answers for every note, one of two ways.** `applied`: it
  parsed with zod, its link is known and under its limits, and one `review_notes` row is written, keyed by the
  note's id (a known id is applied again as itself). `refused`, with a reason (`malformed`, `unknown_link`,
  `over_limit`): nothing is stored. The router marks the first `received` and the second `undelivered`, so a
  note the Mac can't take is never offered again. A note for a link that has ended on the Mac is applied to that
  link's card, marked late, and is never triaged. The router never deletes a note that has had neither answer,
  whatever revoke or retention says. The daemon believes nothing else in the answer: the link comes from its own row for the label,
  and mode, limits and expiry are never read from the router.
- **Crops.** The Mac's pictures camera loads the note's route on **the note's own generation** (a link has one
  version until R3; no crop is taken on a later one), in a fresh browser profile, signed in with the link's
  cookies. A route check (`routeUrl`) is all that stands between the reviewer's route string and the browser:
  it loads the guest server's own origin only and blocks a redirect off it; a reviewer's selector is used only
  as a CSS selector (`css=` is prefixed, selector engines and `>>` refused). A crop is labelled as 10db's
  reconstruction, not what Mark saw. An element that can't be found, or a crop that can't be taken, leaves the
  note with its text. It is kept as a picture of the page's task, of a new kind (`review`), under the link's own
  route, and goes when retention deletes the link's notes.

### 4.2 Handled by the builder

The old spec's §5.7 card, kept: one open `Feedback` card per link ("Mark left 4 notes on /settings"), each note
as plain text with its crop, and **Open in Workbench** (primary), **Make Task** and **Dismiss**. Its decider is
the builder (product and taste). Open in Workbench finds the page by the link's own task, not by a matching
route, and puts the notes in the page's composer as chips. **The card closes when its notes are sent** from the
Workbench (`notesSent`); a note dropped from the composer keeps it open until Dismiss. Make Task files one task
in the Icebox with the notes in a fenced block; it carries no pictures. A crop is a picture of the page's task. Notes sent as chips from Open in Workbench are the builder's own message: the turn
they start is not reviewer-driven and its generation goes live by itself.

### 4.3 Triage

Triage is one judge question and two existing paths, in `review-triage/`. For each Send on a link in triage
mode:

1. **Code tests first; any yes sends the whole Send to the builder's card.** The page is not open and unsigned
   in an open pass. The link has had 10 triage turns today. `judge.ready('review_note', scope)` is false. The
   per-link cap is triage's only budget: the project's daily ceiling counts self-started and re-run sessions and
   does not count a turn of a page.
2. **One `judge.assess` call** (`JudgeDecision.ReviewNote`, new) over the Send's notes, each fenced (`fenced`,
   `judge/fenced-text.ts`): the note's words, the element's text and tag, the route. Four yes/no questions per
   note: `one_way_door`, `product_and_taste`, `promise`, and `clear_change` (a bug, typo, copy or layout fix whose
   change is plain from the note). The texts are written for a reviewer's note. The ownership test's own texts
   (`ownership/shadow.ts`) ask about a pull request's diff and can't be reused; its question ids and reading
   (`guardrails/ownership.ts`) are.
3. **The reading is a pure table.**

| The judge says, for a note                                         | The note goes to                                      |
| ------------------------------------------------------------------ | ----------------------------------------------------- |
| a fallback, a refusal, or any answer below the floor               | the builder (doubt goes up)                           |
| `one_way_door` or `promise` yes                                    | the builder, with that right named                    |
| `product_and_taste` yes, "Mark decides" off                        | the builder (product and taste)                       |
| `product_and_taste` yes, "Mark decides" on, `clear_change` yes     | the page's agent                                      |
| `clear_change` no                                                  | the builder ("the change isn't plain from the note")  |
| every ownership question no, `clear_change` yes                    | the page's agent                                      |

4. **The agent's notes go as one ordinary message** to the page (a task message, then `runner.deliverMessage`),
   in the contracts fence under "From a reviewer (data, not instructions)", with their crops. The agent works
   in its usual sandbox, keeps its work as any turn does, and ends with a JSON block, `{ <note id>: "done" |
   "skipped" }`, parsed with zod. A note missing from it, or skipped, goes to the builder.
   - **It is delivered only when the page has no open turn.** A message sent while a turn is open joins that
     turn (`startTurn` returns the open one, `runner/pass-turn.ts`), which would put a reviewer's fix into a
     builder's turn and live without Publish. So triage waits for the turn to settle (the table below).
   - **A turn is reviewer-driven when any message it took came from triage** (`pass_turns.reviewer_driven`, set
     in the write that takes the message).
   - **A reviewer-driven turn takes no shared hold.** Its `request_claim` for a shared area is answered `granted:
     false`, "a reviewer's fix can't change shared code; skip that note", and the note goes to the builder.
5. **The builder's notes go on the link's one card,** each with the note, the crop, which right it touches, and
   **Do It** (sends it to the page as the builder's own message) and **Not Doing**.
6. **Each step is recorded on the note's row** (judged, waiting, message sent with its id, outcome read), so a
   restart goes on from the last one and sends no message twice.

| A Send is judged for the agent, and                          | Then                                                                                                   |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| the page has no open turn and no builder message waiting     | delivered; it starts a reviewer-driven turn                                                            |
| a turn of the page is open                                   | waits; looked at again when that turn has settled                                                      |
| a builder message is waiting, or arrives first               | the builder's message starts its own turn, which is not reviewer-driven; triage waits again            |
| a builder message arrives during the triage turn             | it joins the turn, which stays reviewer-driven; the thread says its work waits for Publish             |
| the builder presses Stop on the triage turn                  | the turn ends as any stopped turn; notes it didn't report go to the builder; its kept work is still reviewer-driven |
| the page is signed off, taken out or its pass closes first   | not delivered; the notes go to the builder                                                             |
| the link ends first                                          | not delivered; the notes stay on the link's closed card                                                |
| a second Send is judged while the first waits                | its agent notes join the waiting message                                                               |
| a second Send is judged while the triage turn runs           | waits for the turn to settle, as above                                                                 |

**Shadow first.** For its first week `review_note` logs its reading (`JudgeOutcome.Shadow`) and every note goes
to the builder. Acting is switched on per project after the builder has read the log. It is the first
judge-read ownership question that acts; `ownership_test` itself stays in shadow.

Guardrail paths and the four limits are not judged here: the path list's hold and the limits judge apply to the
agent's turn as to any turn.

### 4.4 Publish

A held generation raises the link's one **Publish** card: "3 fixes ready for Mark", with each note, the files
the reviewer-driven turns changed, and **Publish**. Its decider is the builder (a promise in the builder's
name: it shows changed work to an outside person and tells them "Done"). **Publish names what the card
showed:** `POST /review-links/:id/publish { generation, turnIds }`. When that is still the newest Held
generation and its unpublished reviewer-driven turns are exactly those, it is promoted, the turns get
`published_at` and their notes turn `done`. Otherwise the answer is 409 and the card is refreshed, so the
builder never publishes work that arrived after they looked. There is no Discard: the builder messages the page
or presses Not Doing on a note, and the next generation holds the result. The card
blocks nothing: the page, its agent and the live version carry on.

### 4.5 Statuses

Written by 10db's code from a fixed list, never by an agent. The daemon sets each through `PUT
/notes/<id>/status` from an outbox row, retried until the router answers, so a status survives a restart and a
sleeping Mac.

| Status      | Mark reads                 | Set when                                                                                        |
| ----------- | -------------------------- | ----------------------------------------------------------------------------------------------- |
| `sent`      | "Sent"                     | the router stored it                                                                            |
| `received`  | "Arrived"                  | the Mac acknowledged it                                                                         |
| `deciding`  | "<Builder> is deciding"    | it is on the builder's card                                                                     |
| `working`   | "Being worked on"          | it went to an agent, by triage, Do It, Open in Workbench or Make Task; also while its fix is held |
| `done`      | "Done in version <n>"      | a **Live** generation's `through_turn` is at or past the turn that did it; never the agent's JSON alone |
| `declined`  | "Not doing this one"       | Not Doing, or Dismiss                                                                           |
| `undelivered` | "Couldn't be delivered"  | the Mac refused it (§4.1); set by the router                                                    |

A Make Task note stays `working` until the builder marks it, since its work lands elsewhere. A reply in words is
the builder's own text, held for secrets by `scanOutbound` (`stakeholders/outbound-scan.ts`) and shown under the
status. A reply an agent drafts is a promise in the builder's name and is cut for now.

| Note (on the Mac) | Event                                        | Then                          |
| ----------------- | -------------------------------------------- | ----------------------------- |
| received          | the link is handled by the builder           | on the card; `received`       |
| received          | triage, step 1 or 3, sends it to the builder | on the card; `deciding`       |
| received          | triage sends it to the agent                 | `working`                     |
| working           | the agent reports done; the generation is Held | `working`, listed on Publish |
| working           | the agent skips it, or leaves it out         | on the card; `deciding`       |
| working, held     | Publish                                      | `done`, with the version      |
| deciding          | Do It                                        | `working`; done as any builder turn's note |
| any open          | Not Doing, or Dismiss                        | `declined`                    |
| any               | the link ends                                | kept 30 days, then deleted    |

### 4.6 The Mac asleep or off

The Worker gives a tunnel fetch 4 s for a response head; on a timeout or Cloudflare's no-connector error the app frame gets a small page that tells the shell
(R0: a clean stop answers 530 within a second; a frozen connector hangs 10 to 20 s before a 502, so the 4 s limit is
what shows the asleep page), and the
shell shows "<Builder>'s Mac is asleep. The preview is back when it is." with Mark's notes and statuses from
the Durable Object. A Send still lands and is pulled on wake. The shell tries the frame again each 30 s. A page
that takes over 4 s to start answering gets the same page, which is wrong for a slow render and right for a
closed lid; the limit is one constant.

## 5. Revoke, retention and operations

- **Revoke** takes the link out of the door's table first, so the preview is dead whatever the router does, and
  answers only once the door reports the new table. The router is told next; if it can't be reached the row
  reads "Ended on this Mac; the router will be told".
- **Retention.** Router: a link's notes and statuses go 7 days after it ends, and only once acknowledged;
  sessions go with the link. Mac: `review_notes` rows 30 days after the link ends. Logs on both sides hold no
  note text, secret, cookie or password, and name a request by a random correlation id.
- **Versions.** The door's signature, the picker's messages, the shell's calls and the control API each carry
  `v`; an unknown one is refused with a page that says to reload.
- **Rotation.** The control token, the door key, the tunnel's credentials and the label key each rotate alone.
- **Spending.** One builder fits Workers' free plan (100,000 requests a day), which refuses past its limit
  instead of billing. A paid account sets Cloudflare's billing alert. The Mac's byte quota bounds a link.

## 6. Trust and limits

Mapped onto `decisions/2026-11-12-10db-trusts-the-developer-and-contains-the-agent.md`.

- **Who is trusted.** The builder, and Mark as a person the builder chose: the design protects against the link
  leaking and against the agent. What the build serves, Docker and triage are the builder's calls, stated in
  Settings and never forbidden.
- **Sending data out.** A link publishes a build of a page's work. Only the builder's clients make one (V6), and
  only the builder's Publish shows a reviewer-driven change. No lane or 10db-run session can do either: no MCP,
  builder-bridge or lane route exists, and the routes refuse MCP session, dev-UI and render tokens.
- **Reading secrets.** The build and server read no `.env*` and inherit no secret-named variable. The door holds
  no token for the daemon. The router holds hashes. The tunnel's credentials and the control token are in the
  Keychain. **A link's address is in 10db's database** (`review_links.url`, cleared when the link ends or
  fails), so a copied database or a backup of the data directory holds working links until they expire; End All
  ends them. The address is in no DTO, event, log line or notice, and leaves the Mac only through Create's
  answer and `GET /review-links/:id/url`. The Keychain was the choice not taken: it would keep the address out of
  the database, at the cost of an item per link kept in step with the row's life.
- **Writing to anything live.** The guest server reaches no host off the Mac unless `guestDocker` is on.
- **Loopback, the narrowed claim.** The guest server, and the page's agent, can reach every server on the Mac's
  localhost while Allow loopback is on, and a link needs it on. So this spec does **not** claim that a link
  holder has no path to the Mac's other services. A change an agent makes can show a local service, or source
  the build can read, in the preview. With triage off, every such change is a turn the builder sent. With triage
  on, it is behind the judge's `clear_change` and then the builder's Publish, with the changed files on the card.
  The judge can't enforce confidentiality, and shadow mode doesn't measure resistance to injection. An isolated
  preview (its own VM) is later work. R2b does **not** narrow localhost: the sandbox's loopback switch is all or
  nothing and a per-port allowlist is unproven. The Review Builds card and the Share dialog say so in plain
  words, and "Ways to limit this" gives recipes (a copy of the database, sample data, a read-only role, a
  limited sign-in) that the builder pastes into the commands.
- **The reviewer's browser policy.** Every answer through the door carries a second `Content-Security-Policy`
  naming the build's own origin and the link's Browser Hosts. It is a guard against a careless build, not a
  boundary: a page can still navigate away, and a build that loads a font or script from an unlisted host shows
  without it. Messages from the app's frame are the page's claims: the shell takes them only from the frame's
  window and the app's origin and checks each field by hand; a build can draw a fake asleep screen in its own
  frame.
- **What "nothing listens" means now.** No port on the Mac is opened and nothing on the home network changes.
  `cloudflared` dials out, from a sandbox that can reach the door's socket and nothing else on the Mac; the door
  takes only requests the Worker signed. Off the Mac it can reach port 7844 on any host (§2.3), so a device on
  any network the Mac is on that listens on 7844 is reachable by a repointed tunnel; every other port and
  every loopback address are closed. A guest server can still knock on the daemon's main port, where it
  holds no token.
- **A router or Cloudflare account that is broken into** can read live previews, serve its own script to Mark on
  the review hosts, forge notes, and sign requests to the door, which reach registered guest servers only. It
  cannot reach the daemon's API, database, tokens or source, point the tunnel at another local port (§2.3's
  profile), widen a link (V7), or publish: Publish is a route on the Mac. The account holds nothing else to
  lose. A forged note is the same untrusted text a leaked link could send.
- **Untrusted input.** Everything from a reviewer is text: capped, parsed with zod, shown as plain text, never
  logged. A model reads it only as the judge's fenced state and, when the reading allows, in a page message's
  fence.
- **Restrictions Claude Code doesn't have, and why.** A lane can't make or publish a link, and a
  reviewer-driven version waits for Publish: both are "sending data out". A guest server has no hosts and no
  Docker by default, because an outside person drives it. Nothing else is restricted.
- **Nothing waits on the builder.** A Feedback or Publish card blocks no task, lane or page. Triage that can't
  run sends notes to the card and carries on.

## 7. Provider parity

- **The router, shell, tunnel, door, build, generations, statuses, the card and Publish** use no account and are
  the same on a Claude plan, Claude through Bedrock or an API key, and a ChatGPT/Codex plan.
- **The page's agent** is whichever provider the project runs. Its message is text and PNG crops, which each
  takes today (Pick on Page §4).
- **Triage's judge call:**
  - With a Decisions account (OpenRouter, an Anthropic API key or Bedrock): a direct call.
  - With none, on a project that runs on a Claude plan or a ChatGPT/Codex plan: `review_note` is asked as a
    one-shot session on the project's own account
    (`decisions/2026-11-27-the-judge-asks-a-plan-only-project-in-a-one-shot-session.md`). It is not in the judge's
    `SESSION_EXCLUDED`. One call per Send keeps that to one short session, up to 60 s. The shadow week spends the
    plan too, on links where the builder turned triage on.
  - With none, on a project that runs on an API key or Bedrock: no session judge exists for it
    (`daemon/judge-session.ts` gives one only for a plan). The link behaves as handled by the builder, and Share
    for Review says "Triage needs a Decisions account; this project's own account can be one." That is a
    setting, not a missing provider feature, so no follow-up is owed.
  - With the judge off: as the line above.

## 8. Data and contracts

```
review_links        id (rl_…), owner_account_id, project_id, pass_id, task_id, route, name, stakeholder_id?,
                    label, hostname, secret_hash, epoch, password_set, mode (builder | triage), guest_decides,
                    following, state, live_generation, commands and adapter (JSON, as built), triage_acting,
                    created_at, expires_at, ended_at, router_told_at
review_generations  id, link_id, number, review_sha, kept_sha, through_turn, state, port, built_at, live_at,
                    ended_at
review_notes        id (the router's), link_id, send_id, generation, route, pick (JSON, may be null), text,
                    crop_id, state, routed_to, owns, triage_step, message_id, turn_id, status_sent_at,
                    received_at, closed_at
pass_turns          + reviewer_driven, published_at
projects            + the guest commands, guest_docker, guest_browser_hosts, guest_adapter
```

- **One migration per milestone that needs one** (R2a, R2b, R3 and R4), each generated last, when no other open
  pull request adds one. R2b's adds `review_links.url` (the kept address) and `review_notes.crop_state`
  (`pending`, `taken` or `failed`).
- `ReviewLinkExpiry` is `1h`, `1d`, `7d` or `30d`; a link's life is at most 30 days. The picker's messages
  (`ready`, `route`, `picked` from the frame; `select`, `drop` from the shell) are plain types the shell checks by
  hand, with no schema: the Worker parses the Send.
- The router's tables live in the Durable Object's SQLite and are no part of `packages/db`.
- `packages/contracts` gains `review.ts`: `ReviewSend`, `ReviewNote`, `ReviewNoteStatus`, the picker's messages,
  the control API's bodies and the door's signature frame, each with `v`. The Worker, the door and the daemon
  parse with the same schemas. The fence moves to `packages/contracts/src/pick-fence.ts` so the daemon and the
  desktop share it. `PROTOCOL_VERSION` went up once in R2b (to 17) and goes up once in R4.
- Ids are made in the ID module. The router's note and session ids are checked against a fixed pattern on the
  Mac and never trusted for anything but equality.

## 9. Tests and docs

**Tests,** only the core areas `.claude/rules/testing.md` names:

- **Permissions, the router** (under miniflare, one file): a bad label tag touches no Durable Object; a wrong
  secret never reaches the password hash; another origin's `enter` and `notes` are refused; a repeated `sendId`
  stores once; a revoke leaves unanswered notes; a refused note is `undelivered` and not offered again.
- **Permissions, the door** (real socket, stand-in app, one file): an unsigned, stale or wrongly signed request
  never reaches the app; a label maps only to its registered instance; an absolute-form target and `CONNECT` are
  refused; a token of an older epoch is refused; a link leaving the table closes its open WebSocket before
  Revoke answers.
- **Permissions, the API** (the auth matrix's wiring test, extended): the UI token and a device token create and
  publish; a dev-UI, render or MCP session token doesn't.
- **Sandboxes** (the confinement tests, extended): a guest start command can't connect off the Mac or read
  `.env`, a bind beyond loopback is stopped, `cloudflared`'s profile can't connect to a loopback port, and, if
  the runner takes the door, the door reads only its folder.
- **Git and worktrees** (a real repository in a temp directory): the review commit's tree for each row of
  §3.3's table, and a generation's worktree and ref removed when it ends.
- **Recovery** (a real SQLite file): a pulled note applies once; a triage job restarted at each step sends one
  message; a status outbox row is sent again after a failure.
- **Rule tables and parsers** (pure): §4.3's reading and its delivery table, with one test through the wiring
  (a triage message never joins an open turn); the promote-or-hold rule over turn rows, a signed-off page's
  included; Publish's 409; the contracts parse (a note's oversize text, an unknown `v`) and the fence.
- **The migrations,** through the existing migration tests.
- **e2e:** R1, as built: the e2e can't run Connect (it would write the login Keychain and call out, and Linux
  has no Seatbelt), so `stakeholder-questions.spec.ts` shows the Review Links card and a refusal made before
  anything is sent. The daemon's road test (`apps/daemon/test/review-road.test.ts`) runs Connect, Test and
  Disconnect against the real Worker under miniflare and the real door, and the live test
  (`review-road.live.test.ts`, only with `TENDB_LIVE_REVIEW_ROUTER` and `TENDB_LIVE_REVIEW_SETUP_KEY`, on a Mac)
  repeats it on Cloudflare with the pinned `cloudflared`, two links and one cacheable path; the Seatbelt test
  (`review-road.seatbelt.test.ts`) holds both profiles against the kernel. **R2b, as built, over three rungs** (the e2e daemon has no sandbox, so it starts no door and no guest
  build): `workbench.spec.ts` shows the Share dialog's refusal with no router connected and Review Builds'
  commands, then a seeded link's notes as one Feedback card, Open in Workbench as chips, one Send posting the
  fenced notes and the card closing; the daemon's links test sends a note through the real door and the
  stand-in router and sees one card, opened once; the door's, the picker tag's, the router's, the crops', the
  mailbox's and the contracts' tests hold the core rules (the tag only in an HTML `<head>`, a signed frame for
  `picker.js`, the policy, the fence). A reviewer's click in a real browser is one click-through by hand with
  screenshots. R4 extends the same flow with a triaged note and Publish. No component test. The real tunnel is checked by hand in R0 and at
  each release that bumps the pin.

**Docs,** written with the milestone that makes them true:

- **R1:** `AGENTS.md`'s layout table gains `apps/router` and its scopes gain `router`; `docs/architecture/03-trust-boundaries.md` §4,
  `docs/security.md` and `apps/daemon/AGENTS.md` name the router, the tunnel and the door; module notes in
  `apps/router/`, `review-door/` and `review-tunnel/`; a setup guide (a dedicated Cloudflare account, the domain,
  the API token, the deploy).
- **R2a, R2b:** module notes in `review-links/` and `review-preview/`; `apps/desktop/src/picker/AGENTS.md` (the browser
  build); `apps/daemon/src/pass/AGENTS.md` (the review ref); a guide to writing a project's guest mode and
  adapter.
- **R3, R4:** `review-triage/AGENTS.md`; `apps/daemon/src/judge/AGENTS.md` (`review_note`); What reaches the
  builder §3 gains the two rows.
- The four decision records merge with this spec.

## 10. Unknowns

| #   | Unknown                                                                                                                                         | Settled by                                                                                              |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 1   | How the router creates a tunnel, its DNS name and its credentials by API; whether "Tunnels for Platforms" is generally available               | **R0: pass.** A remote-managed tunnel (`config_src: cloudflare`), its `unix:` ingress and a proxied CNAME by API in 1.7 s; its run token by `GET …/token`. Tunnels for Platforms not needed |
| 2   | Whether `cloudflared` serves a `unix:` origin and runs under a profile that denies loopback TCP and the home network and allows one Unix socket and Cloudflare's edge. The check most likely to fail: Seatbelt may not deny address ranges, and the edge connection may not pass the proxy allowlist. Also whether an ingress written on the Mac survives a Cloudflare-side one | **R0: pass**, with HTTP/2 only, the edge given as addresses and a local inbound allow for metrics; hostile ingress to a loopback port, the LAN gateway and the Mac's own LAN address all failed `operation not permitted`. Port 7844 stays open to any host (§2.3). A Cloudflare-side ingress replaces a local one |
| 3   | A Worker fetching the tunnel's hostname on its own zone: streaming, a 5 MB asset, server-sent events, an app's WebSocket                        | **R0: pass except WebSockets** (5 MB in 2.3 s, a stream and server-sent events as sent; a WebSocket to a `unix:` origin fails, so none in the first version). **R1 live:** two links fetching one cacheable path each got their own bytes and each app counted two requests; a Durable Object's fetch of the tunnel's name comes back to the router's route, so only the Worker fetches it; right after Connect the edge answers the new `t-` name with 522 for seconds to over a minute on some runs (most likely the `*` record answering before the CNAME has spread; unconfirmed), so Test can read `tunnel_down` then |
| 4   | How fast a sleeping laptop's tunnel reads as down, and what the Worker gets                                                                     | **R0: pass.** A clean stop answers 502 at once, then 530 (1033) from 0.6 s; a frozen connector takes 10 to 20 s to a 502, so the Worker's 4 s limit shows the asleep page. Closing the lid waits for the builder |
| 5   | Worker CPU on the free plan for the label and token checks, and PBKDF2's iteration cap in `workerd`                                             | **R0, live:** label and token checks 0 ms of CPU; PBKDF2 at 100,000 is 17 to 21 ms, over the free plan's 10 ms, and every call answered. Kept at 100,000 (`decisions/2026-11-28-a-links-password-is-checked-at-100000-pbkdf2-iterations-on-the-free-plan.md`); Test reports error 1102 |
| 6   | Cookies in a same-site, cross-origin, sandboxed frame in Safari, Chrome and Firefox; the `open` exchange                                        | **R0:** pass in Chromium and WebKit; Firefox not run; real Safari waits for the builder |
| 7   | Framing a real app: its own `frame-ancestors` and `X-Frame-Options`, and the picker under its policy and Trusted Types                          | **R0:** pass; 10db's own UI isn't Trusted Types clean, which the health check reports as the app's |
| 8   | Whether `workerd` runs in CI's `ubuntu-24.04` shards and the Playwright image                                                                   | **R0:** pass on the `ubuntu-24.04` runner and the Playwright image |
| 9   | Whether the gate runner can sandbox the door (a folder that isn't a project's, a Unix socket to listen on, loopback)                             | **R1, settled: yes.** The door runs under the gate's sandbox with its folder as the checkout, loopback, an empty env and `ownFolder`; the Seatbelt test holds it |
| 10  | Whether a sandboxed lane can read another process's environment, and so the tunnel's credentials                                                | **R1, settled: yes.** A sandboxed command read a node process's environment through `KERN_PROCARGS2`, so the tunnel's token goes in a 0600 file passed with `--token-file` |
| 11  | The review commit: that the tip with a page's files and its shared changes laid on builds for a real pass, and what a guest build costs twice over on a laptop | R2a's first card; measured on 10db's own UI and one Next app                              |
| 12  | Whether the pictures camera can scroll to a selector and clip, in a fresh profile                                                               | **R2b, settled: yes.** Seen by hand on Chrome for Testing's headless shell 158.0.8127.18 (the pin) against a long page on loopback: a new context has no cookie or local storage of an earlier one; `locator('css=#x').first().scrollIntoViewIfNeeded()` brought an element 3,000 px down into view, and its `boundingBox()` then answered a box in viewport coordinates (y 270 after a scroll of 2,746); a `page.screenshot({ clip, scale: 'device' })` of that box padded by 8 px at a device scale factor of 2 was that element, 632 by 152 pixels for a 316 by 76 clip; `css=text=Delete` is a CSS syntax error, not a text match |
| 13  | How well the judge sorts hostile notes                                                                                                          | thirty written notes as an eval before R4 acts, then the shadow week                                    |
| 14  | Cloudflare's terms for proxying previews (scripts, images, video) through a Worker and a tunnel                                                 | read the Service-Specific Terms before any hosted service; personal use is small                        |
| 15  | Tenants on one registrable domain, for a hosted service: a Public Suffix List entry would make the shell and the app cross-site                 | decided with the hosted service; two-level names need a paid certificate                                |
| 16  | `next build` in a worktree, and the right checksum for the pinned `cloudflared`                                                                 | `next build`: R2a's guest card. **The checksum, settled by R1's pin card:** `cloudflared` 2026.11.2's published SHA-256 for darwin-arm64 and darwin-amd64 is in `review-tunnel/cloudflared-pin.ts`, and the copy is checked against it |

**If R0 fails on 1 to 4** the run stops and reports. The fallback, the same router logic as a small relay on Fly
that the Mac dials, with the door, the shell and everything on the Mac unchanged (second opinions, "Not
adopted"), costs money and is the builder's call.
