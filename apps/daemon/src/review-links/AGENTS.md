# apps/daemon/src/review-links

This Mac's connection to its review router: Connect This Mac, Test and Disconnect (spec "2.3 `cloudflared`",
"3.1 Share", as the R1 plan amends them). Built. R2a adds the link rows beside these files.

- `control-client.ts` (`createControlClient`): one function a control call (`POST /installs`, `PUT /door-key`,
  `DELETE /install`, `POST /check`, `GET /mail`, `POST /mail/ack`), each through `outboundFetch` with a 10 s limit (`GET /mail` 120 s, for a backlog), sending and parsing the
  contract's schemas. A throw, a timeout, a 5xx or an answer of the wrong shape is `RouterUnreachableError`
  (502); a 4xx is `RouterRefusedError` (409) with the router's words and status; Cloudflare's error 1102 (a
  503 with `cf-error-type: 1102`) is `RouterCpuLimitError`. The address must be `https`, or `http` whose name
  resolves only to loopback addresses (`RouterAddressError`, 400): the schema lets `*.localhost` through by
  name, so the client checks the address. The control token is read from the Keychain for each call
  and used only when its `rc1.<install>` is this install's: another 10db on the Mac may have connected since
  (`RouterTokenMismatchError`), and Disconnect then leaves its install and secrets alone. A key or token
  outside visible ASCII is refused before the call, and a failed fetch is named by its timeout or socket
  code, never its message, which can quote the header.
- `router-settings.ts`: the four `review.*` `app_settings` keys (address, install, domain, the tunnel's
  hostname), saved and cleared in one write. No secret is ever here.
- `router-connection.ts` (`createRouterConnection`, made once in `daemon/start.ts`): Connect, Test and
  Disconnect run one at a time (409 "Busy"). Connect refuses a connected Mac, checks the address, runs
  `Tunnel.prepare()` before anything is made at Cloudflare, then `POST /installs`, writes the control token,
  the tunnel's token and a fresh 32-byte door key to the Keychain, `PUT /door-key`, and saves the settings;
  any failure after the install is made deletes it (with the answer's own token) and removes each item it
  wrote, and an undo that fails names the install left at the router. The setup key is never stored or
  logged. Test holds the road and calls `POST /check` until it is ok or 20 s have passed on the injected
  clock, 1 s apart; only the first call hashes a password, so only it reports `cpu_limit`. The door's 401
  is `door_refused`, a 502, 530 or no answer at 20 s `tunnel_down`. Disconnect deletes the install, then
  clears the Mac whatever the router said, and says what was left in Cloudflare when it couldn't be told.
- `mailbox.ts` (`createMailbox`, made in `daemon/start.ts`'s review road): pulls `GET /mail` at the door's
  `mail` line, the tunnel's `onRunning`, start and every 15 minutes, one pull at a time (a call during one owes
  one more), only while connected with a link row. The envelope is read loosely and each note on its own: an
  unreadable id is counted and never answered; then `malformed`, `unknown_link` (by label, in the Mac's rows),
  an id already stored is `applied` with no write, `over_limit` (8 notes a Send, 50 Sends a link, counted from
  the Mac's rows; the hourly rate is the router's alone), else one write, `late` when the link has Ended. One
  `POST /mail/ack` answers the batch; a full batch of 400 pulls again. Its log line has counts and a pull id,
  never a note's text, route or pick. Disconnect awaits one pull, 10 s at most (`pullMail`). After each timed
  pull, an Ended link the router was told of is deleted with its notes 30 days after it ended.
- **Nothing is cleaned up at the daemon's start.** The three items are in the login Keychain under service
  `10db`, which every daemon on the Mac shares, while the settings are one data dir's: a start that removed
  "items with no settings" would delete the installed app's secrets. A Connect that died half-way is healed
  by the next Connect, which overwrites the items.
- `test/review-road.test.ts` runs Connect, Test and Disconnect against the router's stand-in (its own
  process), the real door and the tunnel's supervisor with an idle process for `cloudflared`, and holds the
  router's proxy guards through it. `test/review-road.live.test.ts` repeats it against a deployed router with
  the pinned `cloudflared` when `TENDB_LIVE_REVIEW_ROUTER` and `TENDB_LIVE_REVIEW_SETUP_KEY` are set.
