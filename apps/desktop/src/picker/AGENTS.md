# apps/desktop/src/picker

The picker that runs inside a project's Preview window (Pick on Page spec
`~/Agents/notes/10db/specs/2026-11-25-10db-pick-on-page-design.md` §3), not in 10db's own window.

- `picker-source.ts` (beside `vite.config.ts`) bundles `main.ts` with esbuild into one IIFE, served as
  `virtual:picker-source`. `desktop/preview.ts` imports it on the first Mark Up Page and hands it to the
  shell's `open_preview`, which wraps it in a check of `location.origin` and adds it as the window's
  initialization script. It runs in the page's own JavaScript world, so the page can see and forge anything it
  does: the shell and the UI check every pick again (`decisions/2026-11-25-a-preview-window-reaches-10db-only-through-five-checked-commands.md`).
  It hands Vite absolute watch paths: in dev Vite resolves each watched file as an import of the virtual
  module, and esbuild's relative paths don't resolve from one. It reads its own folder only inside `load`,
  because a config read under jsdom has no file URL. Keep `new URL('./src/picker/main.ts', import.meta.url)`
  as the entry: it is how knip finds the picker's files.
- It imports only types from `@10db/contracts`. Its values would bundle zod into every page (81 KB without,
  746 KB with), so the few limits it needs are written in `picker.ts` and checked again by the shell and the
  UI.
- `react-grab/primitives` (MIT) finds the element at a point and its component and source. Importing it
  installs React's devtools hook, so `main.ts` imports it at once and starts the overlay only once the document
  has loaded. `pick.ts` makes a dev server's path relative to the project and drops one that names the Mac's
  own folders. On WebKit a Next server component's frame resolves into Next's runtime, which the shell's
  source rule drops.
- `overlay.ts` draws in a closed shadow root with fixed Selenized colors, since the page has none of 10db's
  theme. Page text only ever goes in through `textContent`.
- The crop is the shell's WebKit snapshot of what is painted, so `send` hides the whole layer (badges, boxes,
  any open note) from the frame before `add_pick` until it answers; `shooting` counts the crops in flight.
- The note is moved by its header, never faded: a ⇧ held to type a capital must not hide it. Reopening the
  pick whose note is already open (a ⇧-click growing the group) keeps what is typed and where it was dragged.
- Its calls into the shell are `channel.ts`. The shell's calls into it are `window.__tendbPicker.drop(ids,
  notice)`, `.flash(id)`, `.heard(take, event)` and `.tidied(take, words)`, through `eval`.
- `note-dictation.ts` is a note's recording: the shell runs it and the words are typed in as they come. A note saved
  while it records closes at once, and its pick goes when the last words and the project's names are in (at most 3 s and
  1 s), which "Back to 10db" waits for like any pick on its way. Its text placement is the composer's
  (`conversation/drafts.ts`), which must stay free of runtime imports from `@10db/contracts`.
- **The reviewer's build** is a second bundle of `browser-main.ts`, emitted by `vite.app.config.ts` through
  `reviewPickerAsset` (in `picker-source.ts`) as `dist-app/review-picker.js`, which the review door serves as
  `/__10db/picker.js` after a prefix declaring `__tendbReview` (the contract's `v` and the shell's origin).
  `browser-picker.ts` only reports: Select sets a crosshair and outlines the element under the pointer with its words,
  never its tag, a press is kept from the page and
  becomes a numbered badge (at most 8) and a `picked` message; a click with no press before it is a pick too, which is
  all that an iPhone's Safari may send an app in a frame. A mouse's drag draws a box (a finger's scrolls the page): the
  pick is then the smallest element round it with `area`, the box's place in what that element holds, so it can be
  found again in a fresh load. Words and pictures the page keeps clicks off (`pointer-events: none`) are picked
  before what lies under them; layers that draw nothing at the point are not. It has no pill, note, dictation or crop. It builds
  nodes from `createElement` and `textContent` only, so a page that requires Trusted Types leaves it working.
  Before it, `quiet-sockets.ts` puts a socket of its own in place of the live-reload one a development app's
  framework makes (Next by path, Vite by protocol): no socket passes a link, and Next's client loads the page again
  about every 40 s without one. Next's also says React's debug data, read from the door's answer at the socket's address
  (`review-door/debug-data.ts`): without it a page never takes a click. `own-address.ts` turns what the page asks of the
  app's own `localhost` address to the page's origin. The script takes its own tag out first, since React compares the
  head with the one the server drew. A link with `picker: off` gets these parts alone (`shellOrigin` is null).
- **The browser-tab build** is a third bundle, of `tab-main.ts`, emitted through `tabPickerAsset` as
  `dist-app/tab-picker.js`. The page that serves it puts a prefix first that declares `__tendbTab`:
  `{ v: 1, mode: 'device' | 'guest', sendLabel, limit, path }`. `tab-main.ts` checks each field by hand (the
  path starts with one `/`, so it stays on the page's origin; the limit is at most `PAGE_PICK_BATCH_MAX`) and
  starts nothing when one is off. It runs the same `startPicker` as the Preview window's, with `config.tab` set:
  - Picks stay on the page until Send, which saves an open note, waits for picks in flight and posts them all in
    one same-origin `fetch` (`tab-channel.ts`): a `PagePickBatch`, or the same picks in guest mode. A refused
    post keeps the picks and says so.
  - Text only: no crop and no dictation (`createOverlay('tab')`), and the shortcut is ⌥⇧M, read from the key's
    position since ⌥ changes what M types on a Mac.
  - Guest mode names no component or source file: it describes the element from the page alone, as the
    reviewer's pick does.
  - In the Preview window `Back to 10db` waits for sends still in flight (`inflight`) before it answers.
- `shell-channel.ts` is its only line to the shell: messages go to `window.parent` with the shell's origin as
  target (never `*`), and the ones it takes must come from `window.parent` and that origin, each field checked by
  hand since the script imports only types. Outside a frame it does nothing. The shell believes none of what
  the page's script says, and the page's script none of the shell's beyond those checks.
- `overlay.ts` adopts its styles as a constructable stylesheet, since a `<style>` element is blocked by a page's
  `style-src 'self'`; `engine` is read from the browser's user agent (`engineOf`).
