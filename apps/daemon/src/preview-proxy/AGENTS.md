# apps/daemon/src/preview-proxy

The reverse proxy from the preview listener to a project's dev server (review links spec "3.1 The reverse
proxy"). Used by the preview listener only. The guest door shares none of it, and it is not
`pictures/app-proxy.ts`, which is the pictures browser's forward proxy.

Built: the pure rules and the HTTP and WebSocket streaming (`proxyHttp`, `proxyUpgrade`), which take the app's URL,
the picker's script URL (web sessions only), the page to show while nothing answers and, for a socket, its owner and
where it is kept. `preview-listener/` calls them. Designed, not yet built: a web session, which would give the picker's
URL.

- `proxy-http.ts`: takes an `http` or `https` app address (a dev server's own certificate is not checked: the request
  never leaves this Mac), judges the raw request path (a URL parser would fold a `..` away first), streams the body both
  ways, and reads a web session's `text/html` page whole to add the picker tag, asking the app for an unencoded
  page (`accept-encoding: identity`). Any other body streams as it arrives.
- `proxy-upgrade.ts`: carries a WebSocket handshake to the app and then joins the two sockets byte for byte. The
  client's socket is in the registry under its device; a revoke writes a real close frame (4401) and destroys both
  ends. A raw socket has no `close(code, reason)` of its own, so the frame is written here.

- `path-rule.ts` (`previewPathVerdict`): one list of refusals (a `..` segment, NUL, backslash, a `.git` segment, a
  `.env*` segment, judged after percent-decoding and case-insensitively) and everything else passes, because a
  dev server's own paths (`/node_modules/.vite`, `.pnpm`, `/@fs/`) must load. It takes a pathname, not a query.
  A refused path is a 404 that never reaches the app.
- `rewrite-headers.ts`: what goes to the app (Host, Origin and Referer name the app's loopback address; 10db's
  `__Host-tendb-*` cookies and every `tailscale-`, `cf-` and `x-forwarded-` header are removed) and what comes
  back (a Location on the app's origin made relative; each Set-Cookie made host-only, an app's own
  `__Host-tendb-*` cookie dropped).
- `inject-picker.ts`: the picker's script tag as the first child of `<head>` for a web session (a shell session's
  page is passed through untouched), with the page's nonce from its CSP header or its first nonced script.

## By hand

Done on 2026-12-29, in Chromium behind a TLS stand-in for `serve`: two plain Vite projects load with no change to their
config, and an edit arrives over HMR's socket. Not yet done:

A real Vite app with a linked workspace package and a real Next app load through `tailscale serve` and the proxy
with no change to either project's config, and HMR's socket holds. Record the run here when it is made.
