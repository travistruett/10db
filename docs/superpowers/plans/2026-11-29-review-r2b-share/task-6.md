# Task 6: crops; settles unknown 12

Read the index's Brief, Global Constraints and the state table "A note's crop" first. Size: Core (a reviewer's
selector and an agent-changed build meet a browser on the Mac). Track A, after task 5. About 170 lines.

**Files.**

- `apps/daemon/src/pictures/`: `camera.ts`, `playwright-camera.ts`, `prune.ts`, `index.ts`, `AGENTS.md`;
  `playwright-camera.test.ts`. `apps/daemon/test/fake-camera.ts`: `crop`, so every test's camera still fits
  `PageCamera`. `apps/daemon/src/review-links/mailbox.ts` (retention marks the crops pruned).
- `apps/daemon/src/review-links/`: new `crops.ts`; `mailbox.ts` (a picked note of a serving link is stored
  `pending`, then `wake()`), `links.ts` (a link's end, break or lost guest aborts its load first),
  `index.ts`, `AGENTS.md`.
- `apps/daemon/src/daemon/start.ts`: make `ReviewCrops` with the daemon's one camera; `wake()` at start;
  `stop()` at shutdown.

**Implements** (from the index, word for word):

```ts
// crops.ts
export interface ReviewCrops {
  /** Queues Pending notes' crops, the newest eight a link; one load at a time. */
  wake(): void;
  /** Aborts the link's load and waits for it; its Pending notes become `none`. */
  cancel(linkId: ReviewLinkId): Promise<void>;
  stop(): Promise<void>;
}
// pictures/camera.ts: PageCamera gains
crop(input: CropInput): Promise<{ png: Uint8Array | null; reason: string | null }>;
export interface CropInput { appUrl: AppUrl; /** From `routeUrl(appUrl, route)`. */ url: string;
  viewport: ScreenViewport; dpr: number; cookies: readonly { name: string; value: string }[];
  selector: string; signal: AbortSignal; }
```

**Step 1, before any code: settle unknown 12.** On the Mac, with the pinned Chromium the pictures camera uses
(`TENDB_LIVE_BROWSER`, as `browser.live.test.ts` runs it) and a scratch script outside the repo, against a
long page served on loopback:

1. a new context has no cookies or storage from an earlier one;
2. `locator('css=' + selector).first().scrollIntoViewIfNeeded()` brings an element far below the fold into
   view, and `boundingBox()` then answers its box;
3. `page.screenshot({ clip })` of that box, padded, at a device scale factor of 2, is the element.

Write what you saw, with the browser's version, in `pictures/AGENTS.md`, for task 9 to copy into the spec's
"10. Unknowns" row 12. If step 2 fails, or a clipped screenshot can't be had at all, stop and report: the cards then ship without
crops and notes keep their words.

**What to build.**

- **`crop`** runs inside the camera's existing fresh-context run and origin guard, as `shoot` does. Each
  cookie is added to the context as `{ name, value, url: appUrl }`, so it is host-only and no attribute of a
  `Set-Cookie` line is parsed here. It loads `url`, fails with a reason when the page lands off the origin or
  errors, and finds the element with `locator('css=' + selector)`, in the card, the code and the test alike:
  a reviewer's string never picks a selector engine and is never evaluated. The clip is the element's box
  padded as Pick on Page pads a pick's, cut to the viewport. The viewport is the pick's, clamped to
  `ScreenViewport`'s bounds; `dpr` at most 3.
- **`crops.ts`.** One load at a time, each under its own `AbortController` and the camera's shot deadline.
  `wake()` keeps each link's newest eight Pending notes and makes the older `none`. For a Pending note:
  1. read its link and generation rows again. The note's generation must serve (a link has one until R3);
     else `none`.
  2. **The route is the reviewer's string.** `appUrl` is `http://127.0.0.1:<port>` of the generation's row.
     `routeUrl(appUrl, note.route)` (contracts, `task-screens.ts`) is the address; null (a route over 512
     characters, one with `#` or a control character, one that leaves the origin) is `none`, and nothing is
     loaded. A note's `Route` is wider than a `PageRoute`, so this check is the only thing between the two.
  3. the cookies are the row's `Set-Cookie` values cut to their `name=value`.
  4. a PNG is kept with `keepScreen` as a picture of the link's task: kind `ScreenKind.Review`, **the link's
     own route** (`/` when the link's route is not a `PageRoute`), the viewport used, no turn. The reviewer's
     route is never written to `task_screens`, which a dev-UI token can read through
     `GET /tasks/:id/screens`; it stays on the note's builder-only row. `setReviewNoteCrop` stores the row's
     id, and the store emits the event.
  A camera whose browser is `fetching` is waited on for 60 s; `off` or `refused` is `none`.
- **Pruning.** `review` stays out of `prune.ts`'s and the store's task-done kinds, which would remove a crop 14
  days after its task is done while its note is still open. Instead the mailbox's retention write calls
  `markScreensPruned(ctx, <the link's notes' crop ids>)` before `deleteReviewLink`, 30 days after the link
  ended, and the picture sweep removes the files. Say so in `pictures/AGENTS.md`.
- **A link that stops serving** (Revoke, expiry, Broken, a lost guest, Disconnect) calls `cancel(linkId)`
  before `GuestPreview.end`, so no load meets a port another process has taken.
- The desktop reads a crop as it reads any picture (`GET /screens/:screenId`); no route is added.
- Logs name a note by its id and the outcome: never its selector, route or text.

**State-table rows:** every row of "A note's crop".

**Tests.**

- **`pictures/playwright-camera.test.ts`,** extended with one test on its stand-in browser: `crop` asks the
  browser for the selector only as CSS (a selector `text=Delete` reaches it as `css=text=Delete`), answers null
  with a reason when the page lands off the origin, and makes a fresh context for the load, and adds each cookie with `url` set to the app's address. Value card:
  `why_new=untrusted input`; `no_claim`: that Chromium scrolls and clips, which step 1 saw by hand.
- The queue has no test of its own: task 8's e2e sees a note without a crop, and the hand check in task 9
  sees one with.

**Spec:** "4.1 Push, pull and crops" (Crops); the old spec's "5.3" (the Studio takes the crops); "10.
Unknowns" row 12.
