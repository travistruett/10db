# apps/daemon/src/review-door

The review door: the process `cloudflared` hands the Worker's requests to, on a Unix socket in its own
folder (spec "2.4 The door"). Built: its launch, its folder, the host, the line protocol, the signature,
the table, forwarding, the adapter's headers, the picker's tag and the limits. Not built: WebSockets
(`docs/architecture/decisions/2026-11-28-the-review-door-takes-no-websocket-in-the-first-version.md`).

- `main.ts` is the door's entry, bundled as `review-door.mjs` beside `daemon.mjs` (`scripts/build.ts`) and
  found by `resolveReviewDoor()` in `paths.ts` (from source, `src/review-door/main.ts` under tsx). It, and
  every file it imports, import only `node:*`, zod, `ws` (its client, for `debug-data.ts`) and `@10db/contracts`: no daemon
  module, no database, no daemon token. It never calls the daemon. It runs as `node <entry> <folder>`.
- Lines are JSON, one a line, parsed with zod on both sides (`lines.ts`); an unreadable one is dropped and
  counted. stdin: `{"kind":"key","key":<base64>}` once, then `{"kind":"reload","version":n}`. stdout:
  `{"kind":"table","version":n}` once the door serves table `n`, `{"kind":"mail"}`, and
  `{"kind":"used","label":…,"quotaFrom":…,"bytes":n}`: a label whose count changed, at most once every 10 s,
  and every label (and each count a table ended) before each `table` line, and every label's at a stop
  (stdin's end or SIGTERM) before the door exits; `onUsed` hears it, and `stop` reads to the door's last line.
  A label that leaves the table and comes back in one run counts from zero again, so a reader adds the
  ended count to the next. The key reaches the
  door on stdin only, never argv, env or a file. The door binds its socket on the key line, and answers a
  reload only once it listens, so a reported table means a bound socket. It exits when stdin closes.
- The folder is `~/.10db/review-door/` (0700), or `<TENDB_DATA_DIR>/review-door` when that is set; the
  host takes it as `dir`, makes it at the first `start`, never at construction, and refuses a socket path
  over 100 bytes. `door.sock` is made 0600 (the door's umask). A socket left by a dead door is removed
  before a start; one a process still answers on is an error. The folder is a protected read of every
  other sandbox (`sandbox/protected-reads.ts`).
- `door-host.ts` (`createDoorHost`) spawns the launch in its own process group, writes the key line,
  records the group's id and its leader's `ps` start time in `<ledgerDir>/review-door.json`, and at a
  start ends a recorded group that is still the one it started (the leader has that start time, or is
  gone while the group lives on). Every signal goes to the group: under srt the spawned pid is srt's
  host and the door its grandchild. `setTable` (the tunnel's supervisor is its one caller) writes `table.json` by rename, writes the reload line and
  waits up to 5 s for the door to report that version; `stop` sends SIGTERM, then SIGKILL after 3 s.
  The door's own exit goes to `onExit`; restarting it is the road's supervisor's.
- `door-launch.ts` (`gateDoorLaunch`) runs the door under the gate's sandbox (srt and Seatbelt), which
  settled spec unknown 9: `forRun` with the folder as the checkout, `sandboxLoopback`, no rules, no
  checkouts, an empty env and `GateRunInput.ownFolder`, which opens the folder past the protected read
  that names it, lets a socket be bound there and reads node and the door's program: the bundle's one
  file, or from source the entry's folder, its package's manifest, tsconfig and `node_modules`, the
  workspace's, and the contracts package, never the workspace root (a dev daemon's data dir is in it).
  The run reads no toolchain; outside the folder and its temp dir it reads only those and the system
  reads. `test/review-road.seatbelt.test.ts` holds it against the kernel, in the app's layout.
- Node's `headersTimeout` starts with a request's first byte, so `main.ts` also closes a socket that has
  sent no request 10 s after it connected; `connectionsCheckingInterval` is 1 s, so the limit holds to
  about a second, and a kept-alive socket with no next request closes after 5 s.
- The host reads the door's stdout and stderr in lines of at most 4 KB (`capped-lines.ts`), and warns
  about them at most once per 10 s per kind (`rate-limited-warn.ts`); the entry exports both for the
  tunnel. Each run has its own reported version and waiters, and a
  line from a run that is no longer the running one is ignored. `setTable` needs a version above the
  last one it gave that run.
- `requests.ts` answers each request. Before the signature: a target that isn't origin-form gets 400,
  `CONNECT` 405 and an `Upgrade` 501. `signature.ts` rebuilds the frame from the method, the target as
  sent and the four `DOOR_FRAME_HEADERS`, and checks the header, 60 s of skew on the door's clock and the
  HMAC (`timingSafeEqual`). Then the door's own paths, matched case-sensitively on `resolvedPath` (escapes
  of unreserved characters decoded, repeated slashes collapsed, dot segments resolved), so `//__10db/mail`
  is `mail` and `/__10DB/mail` is the app's: `hello` takes `-` at epoch and generation 0, or a label at
  its epoch; `mail` only `-` with session `-`; `open` a link's generation, answered by a 302 to its
  `route` with its `cookies`. Anything else under `/__10db/` is 404. A link's request needs its label in
  the table, the table's epoch, an unexpired `expiresAt` and a generation in the link. Every refusal of a
  frame is 401 with no body and `DOOR_REFUSED_HEADER: 1`, the mark the router reads as the door's (an
  app's 401 never carries it); a `Content-Length` that isn't a safe integer is 400; the reason goes to stderr with a correlation id, never a path or a value.
- `table.ts` is the table's schema. Beyond the plan's fields each link carries `shellOrigin`, which
  `framing: rewrite` puts in `frame-ancestors` (of each comma-joined policy), and `appOrigin`, the app's origin in the
  reviewer's browser; each generation carries `folder`, the real path of its copy. A `route` is the contracts' `LinkRoute`: no leading `//`, no backslash. Cookies may carry no `Domain`, labels and generation numbers
  are unique.
- `forward.ts` is the one road to a shared app: the frame's generation's `address` (`127.0.0.1` or `::1`, nothing else parses) and `port`, `Host` set to
  its `host`, no agent, no redirect followed. Removed on the way in: hop-by-hop headers and those `Connection`
  names, `X-Forwarded-*`, `Cf-*`, `X-10db-*` and the two `__Host-tendb-` cookies; removed on the way out:
  hop-by-hop headers, `Clear-Site-Data`, `DOOR_REFUSED_HEADER`, a `Set-Cookie` whose pair holds `__Host-tendb-` in any
  case (a nameless `=__Host-tendb-review=x` too), and a cookie's `Domain`. A `Transfer-Encoding` coding
  other than `chunked` (the `gzip` of `gzip, chunked`) goes on as `Content-Encoding`: `cloudflared` takes no
  other transfer coding. The body's framing is set from what Node's parser read, whatever the method: one
  `Content-Length`, else chunked, else no body, and a `Connection` header can't name either away. So a body
  never reaches the app as a request of its own. A status outside
  200-999 is a 502, and a request that throws answers 502 rather than end the door. `adapter.ts` then applies
  `framing` and adds the two fixed headers (`Referrer-Policy: same-origin`, since `no-referrer` makes a browser send `Origin: null` with a
  form and many apps refuse that; `X-Robots-Tag`) to every answer, the door's own
  included; a request with `Service-Worker` set to `script` gets 404 unless `serviceWorker: allow`. Bodies
  stream, never read.
- The script every page carries. `picker-tag.ts` puts `<script src="/__10db/picker.js">`
  right after `<head>` of an uncoded `text/html` answer to a request for a document, whatever its status (`pickerNonce` reads the
  answer's policies, each comma-split policy must allow it: `'self'` needs no nonce, else the first
  `'nonce-…'`, else the answer is left alone); the stream holds back 32 KB at most and the answer goes
  chunked. `Accept-Encoding` is dropped only from a request for a document (`Sec-Fetch-Dest` `document` or
  `iframe`, else an `Accept` naming `text/html`). `GET /__10db/picker.js` (a link's signed frame, as `open`)
  answers a one-line prefix naming the link's `shellOrigin` (null with `adapter.picker: off`, which leaves only the script's
  quiet live-reload socket and its calls home, `quiet-sockets.ts` and `own-address.ts` in `apps/desktop/src/picker`) and
  `ownOrigins`, every origin the app may call itself by, then the folder's `picker.js` (copied there by
  the host before each start, from `pickerFile`; read once per run; 404 when absent) and counts toward the
  quota. `browserPolicy` adds a second `Content-Security-Policy` (`'self'` and the link's `browserHosts` for
  `default-src` and `connect-src`, `form-action 'self'`) to every answer piped from the app. **It is a guard
  against a careless build, not a boundary:** a page can still navigate the frame to another site. A
  `<head` inside a comment or a `>` inside a quoted attribute can misplace the tag; the picker is then
  missing on that page and the shell says so.
- `dev-app.ts` holds what a running development app needs of a door, all pure
  (`docs/architecture/decisions/2026-12-21-a-share-runs-the-projects-own-app-in-a-copy.md`):
  - `devToolRefusal` judges a target before it is forwarded; a refusal is a bare 404. It undoes escapes until none is left, in
    the path and the query, and refuses a dot name, `__` first segments but a few, named tools, `.map`, `__debugger__`, and any
    file of this Mac outside the copy's folder: after `/@fs/` or `/@id/`, wherever they stand, or by a bare path with
    one of Vite's file queries (`raw`, `url`, `inline`, and a bare `import`, `init` or `worker`). The same queries inside the copy go
    through, since pages ask for them. A path an image route is asked to fetch (`url=/…`, `href=/…`) is judged by its names too. The copy's own
    path holds a dot name (`~/.10db/`), so names are judged below it.
  - `Origin` and `Referer` name the app's own origin only where they named `appOrigin` exactly; any other value, `null` too, goes on
    as sent. `x-middleware-*`, `x-invoke-*`, `x-original-url` and `x-rewrite-url` are dropped.
  - A `Location` on the app's own address becomes a path. A status of 500 or more keeps its number (502 and 530, which the router
    reads as a sleeping Mac, become 500) and loses its body and headers.
- `debug-data.ts` answers `GET …/_next/hmr?id=…` (and `webpack-hmr`), which `devToolRefusal` refuses in any other form. Next holds
  a page still until React's debug data has come over its live-reload socket, for the page and for each step inside the app. The door
  opens that socket, hands on only binary messages of type 0, each with its length in front, and an empty one every 25 s, and sends
  nothing. `blank-debug-rows.ts` blanks the values in them first. Sending only the end mark, or no data at all, breaks the page: React
  fails or waits on each reference to a row that never came. A React or Next upgrade that changes the rows shows as a page that takes no
  click and a line in the door's log. The rest of the socket (errors with their source, changed files, tools) stays here. The path is Next's own because the
  router passes no path under `/__10db/` but the picker's.
- `kept-pages.ts`. A development server makes a page the first time it is opened, and the router gives up after 4 s and shows the
  Mac as asleep. A `GET` for a document with no head after 3 s is answered with a page that asks again in a second, and the
  request to the app is kept (15 s, counted among the link's open answers): the next ask for that target from that session with those
  cookies takes its answer. After 2 minutes in all the reviewer gets a 504 page. Any other request waits as long as the router does.
- `limits.ts`: 256 open answers a link (a development page asks for hundreds of files) (429 past it) and the byte quota, counted by label in memory from the
  table's `quotaFrom` and started from zero only when a table names another `quotaFrom` instant (`…00Z` is `…00.000Z`), never for a new
  epoch or amount; what is left is `quotaBytesLeft` less the count. A chunk that doesn't fit uses up the rest. An answer whose
  `Content-Length` is over what is left gets 429; one that runs past it is cut.
- A reload serves the new table first, then ends every open answer whose link (label and epoch) or
  generation it no longer has, waits for those sockets to close, and only then reports the version.
- `door.test.ts` runs the real door under a plain launch (tsx) against two stand-in apps.
