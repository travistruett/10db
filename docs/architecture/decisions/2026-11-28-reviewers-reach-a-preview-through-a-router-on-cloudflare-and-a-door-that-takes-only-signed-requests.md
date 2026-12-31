# Reviewers reach a preview through a router on Cloudflare, a tunnel the router mints, and a door that takes only signed requests

- **Date:** 2026-11-28
- **Supersedes:** `decisions/2026-11-27-guests-reach-a-studio-over-a-cloudflare-tunnel-on-a-listener-that-routes-no-api.md`
- **Amends:** `decisions/2026-11-25-a-shared-mac-answers-on-its-tailnet-address.md`
- **Amended by:** `decisions/2026-11-28-cloudflared-runs-under-its-own-seatbelt-profile-which-leaves-port-7844-open-to-any-host.md`, for the tunnel's sandbox and where its ingress is written
- **Amended by:** `decisions/2026-12-22-one-sign-in-to-cloudflare-connects-this-mac-to-its-router.md`, for the access token the Mac holds while it is set up
- **Amended by:** `decisions/2026-12-31-the-review-router-deploys-itself-from-main.md`, for where the deploy token is kept

## Decision

Built. The design is `~/Agents/notes/10db/specs/2026-11-28-10db-review-loop-design.md` (§2, §3.2, §4.1,
§5, §6).

- **A router on Cloudflare is the front door and the mailbox.** It is a Worker and one SQLite-backed Durable
  Object per install (`apps/router`). It checks a link's label, secret and password, serves the review shell,
  streams the preview, keeps the reviewer's notes and each note's status, and answers an asleep page when the
  Mac can't be reached.
- **What the router holds:** hashes of link secrets and passwords, sessions, notes, statuses, display names, a
  control-token hash, the door key, and one Cloudflare API token scoped to tunnels and the preview zone's DNS.
  It holds no source, no 10db token and no model key, and stores no preview bytes.
- **No tunnel protocol of 10db's own.** 10db runs a pinned `cloudflared` (a `PinnedRelease`, `--no-autoupdate`)
  as the daemon's child while a link is live. The router creates each install's tunnel and DNS name through
  Cloudflare's API and hands the Mac the tunnel's credentials once. The Mac never holds a Cloudflare API token, with one
  exception: the token the first run deploys the router with, which is removed after the deploy.
- **`cloudflared` runs under a sandbox profile whose only local destination is the door's socket:** loopback
  TCP denied, that one Unix socket allowed, Cloudflare's edge as its only hosts. Whatever ingress Cloudflare's
  side sends it, the tunnel reaches nothing on the Mac but the door. The ingress is also written on the Mac
  where Cloudflare allows it, as a second layer. The R0 spike must prove the profile with the hostile case at
  two targets, a loopback port and an address on the home network. If it can't prove both, `cloudflared` does
  not ship; with only loopback proven it is the builder's call.
- **The router lives in a Cloudflare account of its own,** apart from the one that holds `10db.app`: a token
  that can edit tunnels can edit every tunnel in its account.
- **The door** is its own small process on the Mac, listening on a Unix socket in `~/.10db/review-door/`, never
  a port. It refuses every request that lacks a valid signature: an HMAC-SHA-256 under a per-install door key
  over the version, the time (within 60 s), the method, the label, the link's epoch, the path, the generation
  and the session.
  Only the Worker holds the key besides the Mac. A request to the tunnel's public name that the Worker didn't
  make gets the refusal.
- **The door sends a request only to a registered server instance** named by the daemon's table. It never uses
  a port, host or URL from a request, follows no redirect, refuses absolute-form targets and `CONNECT`, pins
  `Host`, and strips hop-by-hop headers, forwarded headers and the review cookies. It adds the picker tag to
  HTML; the Worker rewrites nothing.
- **Labels are signed.** The Worker checks an HMAC in a link's host label before it touches a Durable Object.
- **Mail is pushed and pulled.** After a Send the Durable Object makes one signed request through the tunnel;
  the door prints a line and the daemon pulls. The daemon also pulls when the tunnel connects and every 15
  minutes. The daemon calls the router; the router never calls the daemon, and the door holds no credential for
  it. No socket to a Durable Object stays open.
- **A link's mode, limits and expiry live on the Mac** and are enforced there again. The router can't widen
  them, and can't publish.
- **Delivery is durable.** Notes have stable ids and apply once. The Mac answers each note `applied` or
  `refused` with a reason, and a refused one is shown to the reviewer as not delivered and never offered again.
  The router never deletes a note that has had neither answer, whatever revoke or retention says. Statuses go out from an outbox row until the router answers.
- **Revoke** takes the link out of the door's table first and answers once the door has closed its streams; the
  router is told next and retried.
- **Previews are on a registrable domain of their own,** never `10db.app`, one first-level name per origin.
- **No Tailscale is involved.** The reviewer's path is browser, Cloudflare, `cloudflared` dialed out from the
  Mac, the door, the preview. The amended record's "the tailnet is the only reach" still holds for the daemon
  and for the builder's own devices.
- **The fallback** if the spike finds `cloudflared` unfit is the same router logic as a small relay on Fly that
  the Mac dials; the door, the shell and the Mac's side don't change. Nothing switches to it by itself: it
  costs money, which is the builder's call.
- New Link and End All raise the link's epoch on the Mac, and the door refuses every older session at once.
- Calls and their costs:
  - Cloudflare and the router see preview traffic in the clear. A router or Cloudflare account that is broken
    into can read live previews, forge notes, serve script to a reviewer on the review hosts and sign requests to
    the door. It cannot reach the daemon's API, database, tokens or source.
  - Self-hosting the router means the builder's own Cloudflare account. A Node host is later work.
  - Ending one session takes up to 15 minutes to bite, because the Worker checks a signed session token without
    a storage read. Revoke of the link is immediate, on the Mac.

## Why

- **What changed since the superseded record.** A laptop is the normal host, so asleep is the common state. A
  reviewer checks each note's status on the same link, mostly while the builder is away. Notes may reach an
  agent. A later hosted service can't ask each customer to own a zone and a tunnel. Three of the four need a
  place off the Mac that is always up and holds little.
- **Why not a WebSocket the Mac dials to a Durable Object** (the first design of 2026-11-28). Two outside
  reviews found the same faults: a multiplexer through a Durable Object has no real flow control (a 128 MB
  isolate, unbounded queues, one slow download stalling every link), and open streams or timers keep the object
  awake, which is the one way this design burns money. `cloudflared` already solves streaming, reconnects and
  back-pressure.
- **Why the door's signature.** A tunnel publishes a hostname, and the superseded record's own worry was a
  hostname that reaches something it shouldn't. With the signature the door fails closed however the request
  arrived. The signature guards only the door, and an ingress written on the Mac may be overridden from
  Cloudflare's side, so the sandbox around `cloudflared` is what stops a Cloudflare-side change from pointing
  the tunnel at another port.
- **Why a Unix socket.** A sandboxed run with loopback on can connect to any local port. It can't connect to a
  socket in a folder it may not read.
- **Why the router mints the tunnel.** The superseded record had the builder make a tunnel and a wildcard by
  hand so that no API token existed. The token now sits in the router, scoped to a zone that holds nothing but
  previews, and the builder's setup is one deploy and one paste.
- **Why the picker is added at the door.** A Worker on the free plan has 10 ms of CPU a request, and running the
  rewrite in the Durable Object would put it back in the path of every byte.
- **Why push with a 15-minute pull.** A thousand Macs pulling each minute is 43 million requests a month. A push
  through the tunnel costs one request per Send, and the pull covers a push that was lost.
- **Why signed labels.** A label that names a Durable Object lets a scanner create objects without limit.
- **Turned down:** the superseded design (no statuses or mailbox while the Mac is asleep, a tunnel per
  customer); a relay on a server 10db patches (kept as the fallback); ngrok (pays for the part `cloudflared`
  gives, and still needs a mailbox); Workers VPC (beta, static bindings, WebSockets undocumented); the preview
  built or hosted in the cloud (code and build secrets leave the Mac); Tailscale Funnel (no custom domain, no
  visitor check).
