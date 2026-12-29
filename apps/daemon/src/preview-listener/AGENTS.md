# preview-listener

What a paired phone or another Mac opens a project's app through, on its own tailnet port (`PAGES_PORT_DEFAULT`), apart
from the share listener's. `sharing/pages-share.ts` opens and closes it.

- **It is a server of its own and never the API's app.** `api/credential.ts`, `api/app.ts`'s CORS and
  `api/request-guards.ts` take any listener that is not Share for Main, so an API app on this port would answer as the
  main one does. Only `GET /__10db/open` and `POST /__10db/enter` are 10db's here; every other path is the project's
  app, its own `/health`, `/app` or `/events/stream` included.
- **`admit.ts` is the one judge, for a page and a WebSocket alike**, and it reads Node's raw request before anything
  else does. Node hands an upgrade to a different event, which no Hono middleware sees, so a check added to
  `exchange.ts` alone would leave sockets open. Hono serves only the two exchange answers.
- **An app's answer is written to Node's response, never handed back through Hono.** `@hono/node-server`'s
  `RESPONSE_ALREADY_SENT` is known by a class the package swaps in when its first server starts, so whether it works
  depends on what was imported first: it answered a blank 200 in place of the app.
- **The cookie names its project, signed** (`<projectId>.<secret>.<signature>`), and outlives the session by far. The
  next open reads it to tell whose cookies and storage the browser still holds, which after a restart of 10db nothing
  else could say. It opens nothing by itself. Unsigned, a page's own script could push the cookie out, write one that
  names another project, and have its storage carried into that project's page.
- **Closing destroys every connection** (`close-server.ts`). `closeAllConnections` leaves out a socket an upgrade took
  over, so one client holding a refused one open would keep Stop Sharing, and all that queues behind it, waiting.
- **No service worker is let in** (`admit.ts`: a request that carries `Service-Worker` is a 404). A worker answers for the
  whole origin before the network does. The usual app-shell one would answer the next `open` with its cached page, so no
  link would work again on that browser, for any project; a hostile one would take the ticket. The cost: an app that
  waits for its worker before it draws (some set up MSW that way) stays blank here.
- **Nothing the browser keeps for an origin may pass from one project to the next.** `open` clears cookies and storage;
  the rest is stopped on the way out (`preview-proxy/rewrite-headers.ts`): no answer of an app is stored, and the headers
  a browser remembers for a host are dropped. A cached `/app.js` of one project would otherwise run in the next one's
  page. The cost: each load asks for every file again.
- **A project's page can reach the next project's** if its tab is still open when the next one opens in the same browser:
  one origin, one cookie jar, and `Clear-Site-Data` does not stop a page that is running. Only a port per project would
  part them (the decision says why there is none). For the same reason the first tab shows the second project's app
  once it reloads.
- **Not carried over from localhost:** the app is asked as its own address, so an absolute URL it builds (an OAuth
  callback, an emailed link) names localhost, and a form another site posts to it is refused. A dev login kept in
  `localStorage` is not set, only its cookies.
- **`enter` never clears site data and never redirects to `open`**, so a browser that drops the cookies ends at a 401,
  not in a loop.
- **A session is a socket on the `SocketRegistry`** (listener Preview, the opening device's id), so `closeDevice` on a
  revoke and `closeListener` on a stop end it with the calls that close a device's streams. A session this Mac's own
  window opened has `deviceId: null`, which no revoke closes.
- **`locationOf` encodes only what a header can't hold.** The route is a URL's path already: encoding the whole of it
  turns `%20` into `%2520`, and normalising it with `new URL()` can turn a path into `//host`.
- **Looking keeps the app up.** Each request, and each minute a socket or a stream stays open, renews the preview's own hold
  (`keep-up.ts`), which starts the app when nothing answers. The browser gets a page that asks again meanwhile.

Nothing in the UI opens a session yet; `POST /projects/:projectId/preview/session` answers the address to open.

## By hand (not yet done)

Whether Safari honours `Clear-Site-Data` on the open answer _and_ keeps the cookies the next answer sets. On a Mac and an
iPhone: open one project twice in one browser, then a second, and confirm the page lands signed in with no loop. If
Safari ignores the header, only a stale cookie or stored value of the first project's app could remain.
