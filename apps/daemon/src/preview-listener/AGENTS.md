# preview-listener

The listener a paired phone or another Mac opens a project's app through, on its own tailnet port (default 4320,
`PREVIEW_PORT_DEFAULT`), apart from the share listener's.

- **It is its own Hono app and is never mounted on the API's.** `api/credential.ts`, `api/app.ts`'s CORS and
  `api/request-guards.ts` take any listener that is not Share for Main, so an API app on this port would answer to
  that. `createPreviewApp` mounts no API route: only `GET /__10db/open` and `POST /__10db/enter` are 10db's, any
  other `/__10db/` path answers 404, and every other path is the project's app, passed to `forward` once a session
  holds. An app's own `/health`, `/app` or `/events/stream` is therefore the app's, never 10db's.
- **One credential: the session cookie** (`__Host-tendb-preview`). The app reads only that cookie, never a bearer, a
  device token or a header an API credential travels in, and asks `authorize(Listener.Preview, …)` in
  `api/auth-matrix.ts`; the wiring test asks it for every API route class with every credential and must never reach
  a handler. A row of the matrix that passes on this listener is the open and enter exchange and the app.
- **Host and Origin are checked first.** The lists come from `sharing.previewAllowlists()`: `<fqdn>:<preview port>`
  and `https://<fqdn>:<preview port>`, and nothing while sharing is not Ready (503).
- **The open exchange takes two answers.** `POST /projects/:projectId/preview/session` (the API) issues a ticket:
  24 random bytes, 30 seconds, one use, held in memory and never persisted. `GET /__10db/open?ticket=…` reads it
  without spending it, ends the session this browser held, answers `Clear-Site-Data: "cookies", "storage"` and an
  auto-submitting form. `POST /__10db/enter` spends it, sets the session cookie and the dev login's cookies and sends
  a 303 to the route. `enter` never clears site data and never redirects to `open`, so a browser that drops the
  cookies ends at a 401, not in a loop; a second project opened in the same browser repeats the exchange, which
  ends the first session and lands signed in. `route` is a path with one leading slash (`PreviewSessionBody`).
- **A session is a socket on the `SocketRegistry`** (listener Preview, the opening device's id), so
  `closeDevice` on a revoke and `closeListener` on a stop end it with the calls that close a device's streams. A
  session the host's own window opened has `deviceId: null`, which no revoke closes. A session lasts 12 hours past
  its last request; each proxied request renews it and the project's app hold (`renewHold` in `start.ts` marks
  the project's running copy as seen).
- **The dev login's cookies** come from the project's kept sign-in (`pictures/storage-state.ts`) through
  `loginCookieLines`: no Domain, always Secure, expired and malformed ones left out, and a cookie named like the
  session's never set.
- **`standInForward` is a plain 503** until the reverse proxy to the project's app is built; it reads nothing of
  the request.
- **Open by hand, before trusting the exchange on Safari:** whether Safari honours `Clear-Site-Data` on the open
  answer _and_ keeps the cookies the next answer sets. This is unverified; a lane has no Safari. Check on a Mac and
  an iPhone: open a project twice in one browser, then a second project, and confirm the page lands signed in with
  no loop. If Safari ignores the header, the exchange still works (the old session is ended on the daemon's side),
  and only a stale app cookie of the first project could remain.
