# sharing

Shares this Mac's daemon on the builder's tailnet through `tailscale serve`.

- `tailscale-cli.ts` is the only module that runs the Tailscale CLI. `findTailscaleCli` reads no environment;
  `TENDB_TAILSCALE=off` is parsed in `daemonOptionsFromEnv` (`tailscaleOff`) and `start.ts` then passes
  `cli: () => null`, so the e2e daemon sees no Tailscale on a Mac that has one. `TENDB_TAILSCALE_CLI=<absolute path>` (`tailscaleCli`) names the CLI to run instead of the search (`start.ts` composes `tailscaleOff`, then `tailscaleCli`, then `findTailscaleCli`). `createTailscaleRun` uses
  `execFile` with no shell, a 10 s default timeout, 1 MiB of output and an environment of `PATH` and `HOME` only; it
  never rejects. Lanes can't run the CLI, so nothing here is tested against a real one: the zod schema reads only
  the fields 10db needs, and an unreadable answer throws `TailscaleUnreadableError`, naming the field, never a value.
- `certificate-probe.ts` runs `tailscale cert --cert-file - --key-file - <fqdn>` and keeps only the exit status and
  the last 500 characters of stderr; stdout (the key) is dropped. `tick` runs when due, 60 s after a success and 10
  minutes after a failure; `current()` never runs the CLI.
- **The probe never makes the first certificate on its own.** 10db can't see whether a certificate exists without
  running `tailscale cert`, and the first issue publishes the name for good. The sharing service therefore calls
  `tick` only for a name the builder has pressed Get Certificate for: `app_settings` key `sharing.certificateFor`
  holds the SHA-256 hex of that fqdn, never the name. A changed name needs a new click.

- `serve-mapping.ts` is pure. `isTendbMapping` is true only for `Web["<fqdn>:<port>"]` with one `/` handler proxying
  `http://127.0.0.1:<port>`, a `TCP[port]` entry that is exactly `{ "HTTPS": true }` and no Funnel on the name.
  `loopbackMappingOn` is the same check without a name, used only to remove 10db's mapping while the name is
  unreadable. `shareRefusal(port, mainPort)` takes the main listener's port because it is only known at run time.
- `sharing-status.ts` (`computeSharingStatus`) is pure: the Remote Access checklist and state from the service's
  readings. `sharing-settings.ts` owns the `sharing.*` `app_settings` keys, `serve-control.ts` reads and changes
  `tailscale serve` and caches the last status, and `sharing-service-api.ts` holds the `SharingService` interface and
  `SharingRefusedError`.
- `sharing-service.ts` runs `set`, `requestCertificate`, `start`, `stop`, the refresh a stale `status()` starts and the
  60 s monitor on one queue. Stop and shutdown unserve first, then close the share sockets, then the listener, and
  remove only a mapping that is 10db's. A start with a Funnel, TCP or foreign mapping on the port never listens
  (`blocked`); a start that fails for Tailscale or certificate reasons (`retry`) is tried again by the monitor, a held
  port is not, and the monitor only removes 10db's mapping while the listener is down. `set` refuses with
  `SharingRefusedError`, whose message is shown to the builder (task 10 maps it to 409).
- `pages-share.ts` is the share's second port, where `preview-listener/` shows a project's own app. It is a follower:
  `followPages` runs after every start, Share and monitor tick, so the pages port is up while the share is, and
  answers only while the share does (`pagesAllowlists` is null while it is paused), and
  nothing about it enters `steps`, `state` or `pausedReason`. A reader that asks "is phone access broken" must keep
  getting the share's answer alone. The port turned itself on for Macs that already shared, so it takes nothing over:
  `sharing.pagesMapped` records the mapping 10db made (written before it is made), and any other mapping on the port,
  one shaped exactly like 10db's included, is a problem to show, never one to remove.
- While sharing is on, the 60 s monitor publishes `sharing.changed` whenever the status it reads changes (its state
  or its steps), so a tick that finds the CLI gone publishes even when the state label stays `paused`. The bar's
  sharing icon refetches only on that event, or on Remote Access's 10 s poll, which fills the same query; a removed
  CLI clears the icon within a minute.
- `connect` (`POST /sharing/connect`, the icon's Turn on Tailscale) runs `tailscale up` on the same queue, cut off at
  10 s, then refreshes and, while sharing is enabled, brings the share back at once rather than on the monitor's
  next tick. A timeout means Tailscale waits on a sign-in; it and a non-zero exit refuse with the CLI's own words
  (`SharingRefusedError`, 409). The route runs a command on the Mac, so it takes only the window's UI token: a paired
  device passes the share listener's API row in the auth matrix and is refused in the route (403).
- **Stay Reachable** (`sharing.stayReachable`, off until turned on) is set by `PUT /sharing/stay-reachable`, which
  takes the window's UI token or a paired device's. While it and `sharing.enabled` are both on, keep-awake holds
  `caffeinate -i` whatever its mode (`reachable` in `start.ts`); every Share, Stop and Stay Reachable change publishes
  `sharing.changed`, and `start.ts` refreshes keep-awake on it.
- `PUT /sharing` (Share and Stop) takes a device's token too. A remote window and the phone hide the switch, since it
  would cut them off, and the route doesn't refuse one.
  `POST /sharing/certificate` runs `tailscale cert` on the Mac, so it refuses a device (403), as `connect` does.
- `power-facts.ts` answers `GET /sharing/power`: `/usr/bin/fdesetup status` and `/usr/bin/pmset -g`, run with
  `execFile` (no shell, 5 s) on macOS only, on request, kept for a minute. FileVault's null means unreadable. A null
  restart after a power failure is no `autorestart` line (a laptop) unless `restartUnreadable` says `pmset` failed,
  printed another value, or the daemon isn't on macOS. Deferred FileVault enablement reads as on. 10db never
  runs `sudo`; Remote Access shows the `pmset` command to copy.
- A daemon that is not sharing (no listener, not enabled) neither unserves its port on Stop or shutdown nor records an owed
  unserve: the port's mapping may be another daemon's (`notSharing` in `sharing-service.ts`). An unserve an earlier Stop
  owed is still retried by the monitor and at start.
- Both listeners leave an idle kept-alive socket open until the client closes it (`SERVER_OPTIONS` in
  `listeners/index.ts`): Node's default closes one after about six seconds, and a client that reuses it just then
  loses its request.
- `share-listener.ts` is the second `serve()` on `127.0.0.1:<port>` with its own `WebSocketServer({ noServer: true })`
  and the same app. `start.ts` hands it `keepAlive` (`daemon/socket-keepalive.ts`), as it does its own: a 30 s ping, and a
  socket that missed one or holds more than 8 MiB unsent is terminated. Its fetch wrapper (and the main listener's in `start.ts`) marks the **env object in place**
  (`Object.assign(env, { listener })`): `@hono/node-server` reads back a symbol the upgrade helper writes on that very
  object, so a spread copy silently breaks every WebSocket upgrade. `EADDRINUSE` answers `{ ok: false, holder }`,
  `holder` from `lsofHolderOf` in `lsof-holder.ts` (`"<command> (pid <n>)"`). That reader runs `/usr/sbin/lsof` and
  checks its `-Fpc` records with zod through the shared `lsof/` module; malformed output, a failed run or a timeout
  throws `LsofUnreadableError`, whose message names the failing fields, never their values. `start.ts` logs it and passes `null` ("another process"). `start.ts` calls `sharing.start()` unawaited after recovery
  and `sharing.stop()` first in shutdown.

## Serve facts

Recorded against Tailscale 1.104.7 (standalone app) on this Mac, with a throwaway
mapping of 4399 to a header-recording listener, removed afterwards (`serve status` back to `{}`).

- **What the share listener receives** through `serve`: the peer is `127.0.0.1`. `Host` is `<fqdn>:<port>`
  (forwarded as the client sent it), and `Origin` passes through unchanged. Serve adds `X-Forwarded-For`,
  `X-Forwarded-Host`, `X-Forwarded-Proto`, `Tailscale-Headers-Info`, `Tailscale-User-Login`, `Tailscale-User-Name`
  and `Tailscale-User-Profile-Pic` to every request from an untagged peer.
- **The `Origin` a built app's WKWebView sends** is inferred, not observed here: `tauri://localhost` or
  `http://tauri.localhost`. The installed window works against its own daemon, whose main listener answers any
  origin but those two (and an opted-in dev UI's) with 403; the share listener allows the same two. A built app's
  request through a real `serve` is still to be observed.
- **Forged headers are replaced:** a request sent with its own `X-Forwarded-For` and `Tailscale-User-Login` arrived
  with serve's values only.
- **`serve status --json` with no mapping** is `{}`.
- **With 10db's mapping** (`serve --bg --https=4399 http://127.0.0.1:4399`):
  `{"TCP":{"4399":{"HTTPS":true}},"Web":{"<fqdn>:4399":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:4399"}}}}}`.
  **An HTTPS mapping has a `TCP` entry of its own**, `{ "HTTPS": true }`. A TCP forward is a `TCP[port]` entry
  with `TCPForward` (or `TerminateTLS`), which this check didn't create. So task 9's "no `TCP` entry" means: the
  port's `TCP` entry is exactly `{ "HTTPS": true }` (no `TCPForward`, no `TerminateTLS`, no other key), and
  `AllowFunnel` has no `<fqdn>:<port>` set to true.
- `tailscale serve` and `serve --https=<port> off` each exit 0 within a second here.
- **`tailscale whois --json <tailnet ip>`** names a peer. `Node.Hostinfo.Hostname` is the device's own name
  ("Travis's S26" for the Android phone), `Node.ComputedName` is the tailnet machine name (`travis-s26`) and
  `Node.Name` is `travis-s26.<tailnet>.ts.net.` with a trailing dot. `readTailnetName` reads only those three and
  runs only for a Tailscale address; `pair` uses it for the device's label, after the code is accepted.
