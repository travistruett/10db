# Task 4: the picker's browser build, the shell's channel, the Worker's two paths

Read the index's Brief and Global Constraints first. Size: Core (the reviewer's side of an internet-facing
check). Track B, after tasks 1 and 2; runs beside task 3. About 380 lines. **The coordinator deploys the
router;** this card never does.

**Files.**

- `apps/desktop/src/picker/`: new `browser-main.ts`, `browser-picker.ts`, `shell-channel.ts`; `overlay.ts`,
  `picker.ts` (two fixes), `AGENTS.md`. `apps/desktop/picker-source.ts` and `vite.app.config.ts`: the second
  bundle.
- `apps/router/src/shell/`: `preview-frame.ts`, `notes-panel.ts`, `shell-calls.ts`, `client.ts`, `shell.html`,
  `shell.css`. `apps/router/src/app-proxy.ts`, `shell-routes.ts`, `AGENTS.md`.
- `apps/router/test/router.test.ts`, `standin.ts` (only what the test needs).

**Implements** (from the index, word for word): `PickerMessage`, `ShellPickerMessage`, `ShellRoadAnswer`,
`REVIEW_PICKER_PATH` (task 1's contracts, used by type only in the browser), and:

> The Worker lets `GET /__10db/picker.js` through to the door as it lets `open`, and serves
> `GET /__10db/road` on the shell's origin (the session cookie, no body): it makes one signed `hello` for the
> label with the 4 s head limit and answers `ShellRoadAnswer`.

**What to build.**

- **The browser build.** `browser-main.ts` reads `__tendbReview` (the door's prefix), waits for the document
  and starts `browser-picker.ts`. It has no pill, no note, no Send, no dictation and no crop: it reports.
  `shell-channel.ts` posts `PickerMessage`s to `window.parent` with `shellOrigin` as the target origin, never
  `*`, and takes `ShellPickerMessage`s only from `window.parent` and that origin, checking each field by hand
  (the page's script imports only types). Outside a frame it does nothing.
  - On start and on each client-side route change (`pushState`, `replaceState`, `popstate`, `hashchange`
    wrapped once): `ready`, then `route`, with `location.pathname + location.search` cut to the contract's
    limit.
  - `select` on: hover outlines an element; a click picks it (the click is swallowed), badges it with a
    number and posts `picked` with `describeNow`'s selector, text and tag, its box and the viewport. At most
    8 badges. `select` off: the page behaves as itself; badges stay. `drop` removes those badges.
  - It reuses `overlay.ts`, `pick.ts`'s `describeNow` and `boxOf`, and the element lookup. DOM is built with
    constructed nodes and `textContent` only, so it runs under Trusted Types.
- **The spike's fixes,** which reach the Preview window's picker too: the overlay's styles go in through
  `adoptedStyleSheets` (a page's `style-src 'self'` leaves it styled), and `engine` is read from the browser,
  not written as `WebKit`.
- **The second bundle.** `picker-source.ts` gains a plugin that builds `browser-main.ts` the way the first is
  built and emits it as the asset `review-picker.js` (no hash in its name); only `vite.app.config.ts` uses it,
  so `build:app` writes `dist-app/review-picker.js`, which task 2's `pickerFile` reads. Keep a
  `new URL('./src/picker/browser-main.ts', import.meta.url)` entry so knip finds the files.
- **The Worker.** `app-proxy.ts` forwards `GET /__10db/picker.js` to the door, signed, under the session
  token, exactly as an app path; every other `/__10db/*` spelling stays refused. `shell-routes.ts` serves
  `GET /__10db/road`.
- **The shell.**
  - `preview-frame.ts` takes every frame message through one listener (the frame's window, the app's origin),
    reads `kind`, and checks each field's type and length before use. An `asleep` message is no longer
    believed alone: the shell calls `GET /__10db/road` and shows the asleep screen only when it answers
    `awake: false` or can't be reached.
  - The panel gains **Select on Page** (a toggle that posts `select`), off by default and off again after a
    pick. A pick shows above the note box as its tag and text with ×; Add Note keeps the note with its pick
    and the frame's current route. A Send carries each note's `route` and `pick` (`shell-calls.ts` sends `/`
    and `null` today), then posts `drop` for the picks it sent. Removing a draft drops its badge.
  - No `ready` within 3 s of a frame load: the toggle is off and reads "Selecting isn't available on this
    page. Write what you mean." A text-only note always works.
  - Picks live only in memory, through a new version and the Mac asleep, as drafts do.
- **By hand, before review:** run the stand-in with a tunnel handler serving a page with the tag, pick an
  element, send, and attach screenshots of the panel with a pick and of the unavailable line.
- `AGENTS.md` in both folders: the browser build, its channel, and that the shell believes no frame message.

**State-table rows:** none of the index's; the shell's own states are the three bullets above.

**Tests.**

- **`apps/router/test/router.test.ts`,** extended with one test: `GET /__10db/picker.js` on the app's host
  reaches the tunnel handler with a session and is refused without one; `/__10DB/picker.js` and
  `/__10db/picker.js/..%2fmail` are refused; `GET /__10db/road` needs the session cookie, answers `awake: true`
  when the handler answers `hello` and `awake: false` when it hangs; a Send whose note carries a pick with a
  501-character selector is refused. Value card: `why_new=permissions (the router)`; `no_claim`: the picker in
  a browser, which the click-through shows.
- No test of the picker or the shell's DOM: the click-through is their check (the index's call 4).

**Spec:** "2.2 The review shell"; "3.2 Open, select and send" (Select, Write and Send); "3.4 The preview
adapter" (`picker`); "4.6 The Mac asleep or off"; the old spec's "3.2 The browser picker".
