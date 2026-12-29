# A project's app answers the tailnet on a port of its own, to a preview session only

- **Date:** 2026-12-29
- **Amends:** `decisions/2026-11-25-a-shared-mac-answers-on-its-tailnet-address.md`, which has one listener for the tailnet

## Decision

- While sharing is on, a third listener on `127.0.0.1` (default port 4320) shows a project's own app, proxied, and
  `tailscale serve` maps the tailnet name to it. It answers no route of 10db's API, whatever the credential.
- Its one credential is a preview session: a cookie a browser gets for a ticket the builder's window or a paired
  device asked the API for (30 seconds, one use). A revoke or a stopped share ends it, and its open sockets. A request
  whose `Tailscale-User-Login` is not this Mac's own is refused, session or not.
- The port follows the share and never holds it back. When it can't be used, Remote Access says why and 10db itself
  stays reachable.
- 10db removes only the pages mapping it made, which it records. A mapping it finds on the port is left alone, even one
  that looks like its own.
- Every project shares the one origin, so opening a project clears the browser's cookies and storage for it, unless the
  browser last held that same project.
  The cost: cookies belong to the Mac's name, not to a port, so this also signs that browser out of anything else the
  builder serves on the same name. 10db's own device token is in the share port's storage, which stays.
- The clearing parts one project from the next, not two that are open at once: while a tab of one is open, its page can
  read the other's app in the same browser. No service worker is let in and no answer is cached, so nothing of a
  project stays behind its tab.

## Why

A project's code must not run on the origin where a paired device keeps its token, so its app can't be a path on the
share port. A port per project would need no clearing, but each one is another mapping to keep, and another port to
collide with the builder's own servers. The port turns on by itself for a Mac that already shares, so it may not take
anything over: a held 4320 must not cost phone access, and a `serve` mapping in front of the builder's own app has the
same shape as 10db's.
