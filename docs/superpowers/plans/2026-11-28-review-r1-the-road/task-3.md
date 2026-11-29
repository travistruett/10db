# Task 3: the Worker and the Durable Object, with the router's test under miniflare

Read the index's Brief, "What R0 changed" and Global Constraints first. Size: Core (the internet-facing check and
untrusted input). Track B, after task 2. Runs beside tasks 5 and 4. Tasks 6 and 7 wait for it. About 750 lines.

**Files** (all new, in `apps/router/`; split further where a file passes about 200 lines).

| File                        | Holds                                                                                                 |
| --------------------------- | ----------------------------------------------------------------------------------------------------- |
| `src/worker.ts`             | the `fetch` handler: classify the host, then hand off. Exports the `Install` class                    |
| `src/hosts.ts`              | pure: a host name → shell, app, control, or other (`t-*` is other)                                    |
| `src/label.ts`              | makes and checks a label's tag and a control token's tag (HMAC-SHA-256 under `LABEL_KEY`, 8 base32 characters) |
| `src/session-token.ts`      | makes and checks the session token; no storage                                                        |
| `src/door-request.ts`       | builds the `DoorFrame`, signs `doorSigningInput` under the door key, fetches `https://t-<install>.<domain>` |
| `src/app-proxy.ts`          | the app's host: `open`, the proxy, the asleep page                                                    |
| `src/shell-routes.ts`       | the shell's host: the three assets, `enter`, `state`, `notes`, `ticket`                               |
| `src/control-routes.ts`     | `control.<domain>`: the setup key, the control token, every call in the index's table                 |
| `src/cloudflare-api.ts`     | the tunnel, its ingress, its DNS record, its token, their deletion; the token probe for `/check`      |
| `src/install.ts`            | the Durable Object: its SQLite tables and methods; its alarm for expiry and retention                 |
| `src/pages.ts`              | "This link has ended", the asleep page and its script, the reload page for an unknown `v`             |
| `src/shell/`                | a placeholder `shell.html`, `shell.css`, `client.ts`; `scripts/build-shell.ts` builds them. Task 6 replaces these three |
| `test/standin.ts`           | starts the built Worker under Miniflare with stand-ins for Cloudflare's API and the tunnel            |
| `scripts/standin.ts`        | runs that on a loopback port and prints one JSON line (`url`, `setupKey`)                             |
| `test/router.test.ts`       | the test below                                                                                        |
| `AGENTS.md`                 | the module's notes                                                                                    |

**Implements:** the index's "The control API" and "The reviewer's side" tables and the Worker's bindings; read
them in the index. **Calls:** task 2's schemas, `doorSigningInput`, `formatDoorHeader`, `DOOR_FRAME_HEADERS`.

**What to build.**

- **Order of checks, which is the security.** Host → label tag (or control token tag) → then, and only then, a
  Durable Object. On the shell's `POST`s: exact `Origin`, JSON content type, at most 64 KB, zod. In `enter`: the
  secret's SHA-256 compared in constant time first; only a right secret reaches PBKDF2 (WebCrypto `deriveBits`,
  SHA-256, 100,000, the link's salt). A wrong password answers 401 with a growing `Retry-After`, at most 30 s for the link, never a lockout. The wait is enforced, not advice: until it has passed the object answers 401 without hashing anything.
- **The object is asked only to** enter, refresh a token, take a Send, answer state, mint and spend a ticket,
  and serve the control calls. The app's proxy checks the token's HMAC and expiry with no storage read. An
  expired token whose session the object still holds is refreshed for the live generation and the cookie reset.
- **The proxy.** Removes any `x-10db-*` header the browser sent, sets `DOOR_HEADER` and the four `DOOR_FRAME_HEADERS`, fetches the tunnel's name with `cache: 'no-store'`, streams
  the answer. **Why `no-store`:** every link of an install shares the tunnel's name and the label rides in
  headers, so a cached file could be served to another link, or after a new version, past the door's checks.
  Cloudflare's docs (the `cache_option_enabled` flag, on by default from 2024-11-11): with `no-store` the
  runtime neither looks in the cache nor stores the answer. `cf.cacheTtl` is not the way: it sets a time to
  live and doesn't bypass. Every fetch in `door-request.ts` sets it, `hello` and `mail` too. No `/__10db/*`
  path but `open` is forwarded from the app's host: the rest answer 404, so a reviewer's session can't send
  `mail` or `hello`. The 4 s limit is on the response head only: clear the timer when the head arrives, so a long stream
  isn't cut. A timeout, a 502 or a 530 answers the asleep page (R0 item 9). The Worker fetches no other host.
- **`open`.** Spends the one-use ticket (60 s), forwards the signed `GET /__10db/open` to the door, and adds
  `__Host-tendb-preview` (`HttpOnly; Secure; SameSite=Strict; Path=/`) to the door's redirect.
- **A Send.** At most 8 notes and 64 KB, 10 an hour and 50 in all for the link; a repeated `sendId` stores once
  and answers the stored ids. Then one signed `POST /__10db/mail`, 4 s, in `waitUntil`: a hint, never awaited by
  the answer.
- **Mail.** `GET /mail` offers every note with neither answer. `applied` → `received`; `refused` →
  `undelivered`, never offered again. A note with neither answer is never deleted, by revoke or by retention.
  The alarm deletes an ended link's answered notes after 7 days and its sessions at once.
- **`POST /installs`.** Constant-time compare of the setup key. `doorSocket` must be an absolute path of at most
  100 characters with no control character. Then, as R0 ran it: `POST accounts/{id}/cfd_tunnel`
  (`config_src: "cloudflare"`), `PUT …/configurations` (the one rule to `unix:<doorSocket>` for
  `t-<install>.<domain>`, then `http_status:404`), a proxied `CNAME` to `<tunnel id>.cfargotunnel.com`,
  `GET …/token`. Any failure deletes what was made. Check each call's shape against the `cloudflare-docs` MCP
  server before writing it.
- **`/check`.** One signed `hello`; the answer carries the router's time and the door's. The token probe: one
  account read a tunnels-and-DNS token can't make (`workers/scripts`) says `wide`; a refused tunnel list or DNS
  list says which policy is missing (R0 item 11). With `password: true` it runs one PBKDF2 at 100,000 first, so
  a free-plan CPU overrun shows as Cloudflare's error 1102 to the caller.
- **The stand-in** (`test/standin.ts`). Bundles the Worker with esbuild, starts Miniflare with generated secrets,
  and gives it an `outboundService` that answers Cloudflare's API from memory (it records the ingress) and sends
  a fetch of the tunnel's name to the Unix socket the ingress named, or to a handler the test passes. It is test
  code; nothing in `src/` knows about it. It sets `CONTROL_HOST`, `PUBLIC_SCHEME`, `PUBLIC_PORT` and `DOMAIN=review.localhost` (index, "Worker bindings");
  every origin the Worker builds or checks (the `Origin` check, `frame-src`, the frame's `src`, the cookies'
  host) comes from those, never from a literal `https://`.

**State-table rows:** none of the index's (they are the Mac's). The link states the router holds are spec §3.6's
"Mark sees" column: live, ended, and the sign-in page after End Session or a new epoch.

**Tests.** One file, `test/router.test.ts`, through the stand-in, the cases spec §9 names:

- a bad label tag gets "This link has ended" and no Durable Object is made (the persistence folder holds none);
- a wrong secret never reaches the password hash (the link's wrong-password count doesn't move);
- `enter` and `notes` from another `Origin` are refused;
- a repeated `sendId` stores once;
- a revoke leaves the notes that have no answer, and `GET /mail` still offers them;
- a refused note is `undelivered` and isn't offered again.

Value card: `why_new=permissions`. No test of the proxy's streaming: the road test (task 7) and the live check
(task 8) run it.

**Decision to write** (named in words until its file exists): a link's password is checked at 100,000 PBKDF2
iterations on Cloudflare's free plan, and Test reports a CPU overrun. Why: the coordinator's ruling in the
index's call 4, with R0's live numbers (17 to 21 ms against 10 ms, every call answered) and that a link lasts at
most 7 days, so a later change of the count reaches only new links.

**Until this lands,** tasks 6 and 7 have no router to run against.

**Spec:** "2.1 The router"; "2.2 The review shell" (the cookies, the `open` exchange); "3.2 Open, select and
send"; "4.1 Push, pull and crops" (Push and Pull); "4.6 The Mac asleep or off"; "5. Revoke, retention and
operations"; "9. Tests and docs" (the router's bullet).
