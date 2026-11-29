# apps/daemon/src/review-tunnel

The review road's tunnel: the pinned `cloudflared`, its Seatbelt profile and the supervisor that runs the door,
then `cloudflared`, while held (spec "2.3 `cloudflared`", as amended by the R1 plan). Built; `start.ts` makes one
when the entry point gives `reviewRoad`, and Test (`review-links/`) is its one hold until R2a's links. Why the profile is shaped as it is:
`docs/architecture/decisions/2026-11-28-cloudflared-runs-under-its-own-seatbelt-profile-which-leaves-port-7844-open-to-any-host.md`.

- `cloudflared-pin.ts`: `CLOUDFLARED_PIN`, 2026.11.2 for darwin-arm64, installed by `ensurePinned` into
  `<dataDir>/tools`. The comment holds both platforms' published SHA-256; the `sha512` is from a download that
  matched it. A bump is its own pull request whose live road check passed.
- `profile.ts`: `cloudflaredProfile`, the raw `sandbox-exec -f` text, built from the door's socket, the
  executable and the token file only. A path that isn't absolute, or holds `"`, `\` or a control character, is
  refused (`TunnelProfileError`). Port 7844 to any host, then the loopback deny, which must stay last. No Mach
  service, no UDP, no read under home but the copy's folder, the socket and the token. When a live run fails,
  add only the allow its log names (`operation not permitted`); a UDP DNS or ICMP denial in the log is expected.
  Never restore `file-read*` or drop the loopback deny. `test/review-road.seatbelt.test.ts` holds it against
  the kernel with `/usr/bin/nc` and `/usr/bin/curl` (node lives under home, which the profile can't read).
- `edge.ts`: `resolveEdge` resolves both regions with `node:dns` (IPv4) outside the sandbox and keeps one
  address of each that is on Cloudflare's published lists; otherwise that region's fallback.
- `tunnel.ts`: `createTunnel`. One step at a time on a promise chain, so the door is never started and stopped
  at once; the pinned fetch runs off the chain, so a let-go stops the door while a download finishes and keeps
  its copy. The first hold starts the door with the Keychain's `review-door-key` (base64) and writes it the
  links of the source `serve` was given (`source(true)`; none without one) under the one version counter, then
  fetches, then starts `cloudflared`; the last let-go ends
  `cloudflared` (SIGTERM, SIGKILL after 3 s), then the door. A `cloudflared` exit backs off 1 s doubling to
  60 s (reset after a run of 60 s or a new first hold); a door exit ends `cloudflared` and restarts both after
  the same backoff, which starts over when the door had stayed up 60 s. A `cloudflared` start that fails while
  the door is down (its socket gone) is that exit, not a halt. A door that won't start, a launch
  that throws, or a missing secret, stops the road with the reason in `refusal` (a `TunnelError`'s own words,
  else a fixed phrase and a code, never a path: the refusal is served to paired devices) until the next hold (any
  hold, not only the first) or `prepare()`; a refused copy is `refused` until the same. `prepare()` (Connect)
  runs `ensurePinned` with `replaceRefused`, so a bad copy is replaced; a hold only refuses it. The two
  `ensure` calls run one at a time, so neither removes a copy the other is installing.
- The tunnel is the door table's one writer
  (`docs/architecture/decisions/2026-11-28-the-review-tunnels-supervisor-is-the-one-writer-of-the-doors-table.md`):
  `refresh()` runs on the chain and writes `source(false)` with the door up, resolving once the door reports it;
  with no door it resolves at once. A source that throws, or a table the door didn't report in time, fails
  closed: the door stops (`DoorHost.stop` fires no `onExit`, so the tunnel sets it down and runs a step), and
  the restart writes the source. A door that starts but serves no first table (the source throws, the door
  dies, the table times out) is not a halt while held: it is stopped and retried after the backoff, with no
  `refusal`; the source's own words only reach the log. `onRunning` listeners that throw are logged.
  `onRunning` fires each time `cloudflared` reaches Running. `idle()` resolves once no hold is out and the
  chain has stopped both processes; it closes nothing, so a later hold starts the road again. The data
  dir, door socket and executable go into the profile as real paths: Seatbelt matches resolved paths.
  `cloudflared`'s lines are read 4 KB at most (`readCappedLines`), and its `ERR` lines warned at most once
  per 10 s (`rateLimitedWarn`), both from `review-door`'s entry.
- Files, in `<dataDir>/review-tunnel` (0700, inside the data dir, a protected read of every sandbox): the
  profile, `token` (0600) while `cloudflared` runs, `cloudflared.json` (pid and `ps` start time) and `home/`,
  the empty HOME. The profile is built before the token is written, and the token (with any `token.*.tmp`)
  is removed when the launch throws, on every stop, and at construction, which also ends a recorded
  `cloudflared` that still has its start time; every hold waits behind that.
- **Spec unknown 10, settled: a sandboxed command reads another process's environment.** `ps -Eww -p <pid>`
  can't run under the gate's sandbox (`/bin/ps` is setuid: "Operation not permitted"), but
  `sysctl({CTL_KERN, KERN_PROCARGS2, pid})` from `/usr/bin/python3 -I` with ctypes printed a node process's
  marker variable. Platform binaries hide theirs; `cloudflared` is not one. So the token goes in the 0600 file,
  passed with `--token-file`, never in `TUNNEL_TOKEN`.
