# The mock-up viewer's frame runs one script of 10db's, pinned by its hash

- **Date:** 2026-12-08

## Decision

- The Mock-ups grid's full-size viewer draws an HTML mock-up in `<iframe sandbox="allow-scripts">`, never
  with `allow-same-origin`, so the frame's origin stays opaque. It runs one script, `MOCKUP_KEY_SCRIPT`
  (`packages/contracts/src/mockup-document.ts`), which posts ← and → to the window, except from a control
  that uses them itself. The viewer takes a message only from its own frame.
- The frame's policy and the window's CSP (`apps/desktop/src-tauri/tauri.conf.json`) both name that script
  by its hash, so a mock-up's own scripts and event handlers stay blocked. `apps/desktop/window-csp.test.ts`
  holds the script, the hash and `script-src` together.
- A mock-up whose HTML names `http-equiv` stays in the frame with an empty sandbox and does not pass the
  arrows on: a frame that may run scripts also obeys a `<meta>` refresh, which would leave the document.
- Everywhere else a mock-up is drawn it runs nothing, the pictures browser included
  (`decisions/2026-11-20-design-review-shows-the-app-to-the-sessions-model.md`).
- In Vite's browser modes the page sends only `img-src`, so there the frame's own policy alone limits its
  scripts.

## Why

A frame keeps its keys to itself: once the builder clicked into a mock-up, ← and → no longer stepped to the
next one, and nothing outside the frame can hear them. The builder chose one pinned script over keeping the
frame locked.

Turned down: moving focus back to the viewer, which left a mock-up with a text field only partly fixed; and
removing a `<meta>` refresh from the HTML before drawing it, since writing parsed HTML out again can be got
around.
