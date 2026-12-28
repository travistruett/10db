# cloudflared runs under its own Seatbelt profile, which leaves port 7844 open to any host

- **Date:** 2026-11-28

## Decision

The review tunnel's `cloudflared` (pinned, `apps/daemon/src/review-tunnel/cloudflared-pin.ts`) runs under a raw
Seatbelt profile of its own, `/usr/bin/sandbox-exec -f`, built by `cloudflaredProfile`
(`apps/daemon/src/review-tunnel/profile.ts`), not under srt and `LaneSandboxSettings`:

- Outbound TCP to any host on port 7844, then a deny of every `localhost` address on every port, written after
  the allows so it wins. Seatbelt's `localhost` also covers the Mac's own addresses and v4-mapped loopback.
- One Unix socket, the door's. Inbound TCP on loopback and a loopback bind, for the metrics listener.
- Reads: the system's (`SYSTEM_READS`), the pinned copy's folder, the door's socket and the token file. No other
  read under the home folder, no write but `/dev/null`, no Mach service, no UDP, no exec but itself.
- `cloudflared` runs `--protocol http2 --edge-ip-version 4` with two `--edge <ip>:7844`. The daemon resolves
  `region1` and `region2.v2.argotunnel.com` outside the sandbox and refuses any address not on Cloudflare's
  published lists ("Tunnel with firewall"), falling back to two known ones.
- The Mac writes no ingress. The router writes it at Cloudflare: `unix:<door socket>`, then
  `http_status:404`.
- The tunnel's token reaches `cloudflared` as a 0600 `--token-file` in the data dir, not as `TUNNEL_TOKEN`:
  macOS shows a process's environment to the same user's other programs, unless a sandbox refuses it.

**The sandbox is the boundary, not the tunnel's configuration.** Whoever can write the tunnel's ingress at
Cloudflare can point `cloudflared` anywhere it can connect, so only the profile stops a repointed tunnel. It
stops loopback and the Mac's own addresses. It does not stop a device on the home network that listens on
port 7844: that is the hole, documented in `docs/security.md`.

The builder ruled to ship with the hole documented. The follow-up that closes it is a forwarder outside the
sandbox that dials only Cloudflare's published ranges, with `cloudflared` allowed only that forwarder's socket.

## Why

R0 (the review loop's spike, 2026-11-28) ran the profile on macOS 27.2 with a hostile Cloudflare-side ingress:

- srt's proxy can't carry the edge link, and Seatbelt names no host but `localhost` or `*`, so "only
  Cloudflare's edge" can't be written as a rule. Port 7844 to any host is the narrowest it takes.
- Without the trailing loopback deny, `127.0.0.1:7844` and `::ffff:127.0.0.1:7844` were reached. With it,
  every loopback and own-address probe failed with EPERM and the hostile ingress rules answered 502, while the
  door's socket was served. The LAN gateway on 7844 was still permitted.
- QUIC under the profile timed out, so the link is HTTP/2. Names resolved inside the sandbox would need the
  mDNSResponder socket; giving the edge by address keeps it closed, and the daemon's own lookup can be checked
  against the published lists, so a poisoned answer can't aim the tunnel at the home network.
- An ingress written on the Mac would be a second layer only for a tunnel the router also writes; the
  Cloudflare-side one replaces it.

The profile was then narrowed from R0's lab, which allowed every read and Mach service: the pinned binary was run
once under the narrowed profile with a made-up token, reached the edge on 7844 over HTTP/2 and was refused there
("Failed to get tunnel"). It verifies the edge with the roots it carries, so it needs no Mach service; the
only denials in its log were the UDP DNS lookups and the ICMP proxy, which are closed on purpose.

Turned down: `LaneSandboxSettings` (its proxy can't carry the link); QUIC (times out under the profile);
an allow-list of Cloudflare's addresses in the profile (Seatbelt can't name them); holding the release until the
forwarder exists (the builder's ruling).
