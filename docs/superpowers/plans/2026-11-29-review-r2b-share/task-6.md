# Task 6: crops; settles unknown 12

Read the index's Brief, Global Constraints and the state table "A note's crop" first. Size: Core (a reviewer's
selector and an agent-changed build meet a browser on the Mac). Track A, after task 5. About 200 lines.

**Files.**

- `apps/daemon/src/pictures/`: `camera.ts`, `playwright-camera.ts`, `index.ts`, `AGENTS.md`;
  `playwright-camera.test.ts`.
- `apps/daemon/src/review-links/`: new `crops.ts`; `mailbox.ts` (a picked note of a serving link is stored
  `pending`, then `wake()`), `links.ts` (a link's end, break or lost guest aborts its load first),
  `feedback-card.ts` (Make Task's pictures), `index.ts`, `AGENTS.md`.
- `apps/daemon/src/daemon/start.ts`: make `ReviewCrops` with the daemon's one camera; `wake()` at start;
  `stop()` at shutdown.

**Implements** (from the index, word for word):

```ts
// crops.ts
export interface ReviewCrops {
  /** Queues every Pending note's crop; one load at a time. */
  wake(): void;
  stop(): Promise<void>;
}
// pictures/camera.ts: PageCamera gains
crop(input: CropInput): Promise<{ png: Uint8Array | null; reason: string | null }>;
export interface CropInput { appUrl: AppUrl; route: string; viewport: ScreenViewport; dpr: number;
  cookies: readonly string[]; selector: string; signal: AbortSignal; }
```

**Step 1, before any code: settle unknown 12.** On the Mac, with the pinned Chromium the pictures camera uses
(`TENDB_LIVE_BROWSER`, as `browser.live.test.ts` runs it) and a scratch script outside the repo, against a
long page served on loopback:

1. a new context has no cookies or storage from an earlier one;
2. `locator('css=' + selector).first().scrollIntoViewIfNeeded()` brings an element far below the fold into
   view, and `boundingBox()` then answers its box;
3. `page.screenshot({ clip })` of that box, padded, at a device scale factor of 2, is the element.

Write what you saw, with the browser's version, in `pictures/AGENTS.md`, for task 9 to copy into the spec's
"10. Unknowns" row 12. If step 2 fails, try `page.evaluate` with the selector as an argument and
`scrollIntoView`; if a clipped screenshot can't be had at all, stop and report: the cards then ship without
crops and notes keep their words.

**What to build.**

- **`crop`** runs inside the camera's existing fresh-context run and origin guard, as `shoot` does, with the
  cookies given as host-only cookies of `appUrl`. It loads `route` (already a `Route`: same origin by
  construction), fails with a reason when the page lands off the origin or errors, and finds the element with
  the selector **as CSS only** (`css=` prefixed, or `querySelector` with the selector as an argument): a
  reviewer's string never picks a selector engine and is never evaluated. The clip is the element's box padded
  as Pick on Page pads a pick's, cut to the viewport. The viewport is the pick's, clamped to `ScreenViewport`'s
  bounds; `dpr` at most 3.
- **`crops.ts`.** One load at a time, each under its own `AbortController` and the camera's shot deadline. For
  a Pending note: read its link and generation rows again; follow the index's table (the note's generation
  if it serves, else the live one as `later`, else `none`). `appUrl` is `http://127.0.0.1:<port>` of that row;
  the cookies are the row's. A PNG is kept with `keepScreen` as a picture of the link's task: kind
  `ScreenKind.Review`, the note's route, the viewport used, no turn. The note's `crop_id` is that row's id,
  and `review_link.changed` is published. Read `pictures/prune.ts` first and say in `AGENTS.md` how long such
  a picture lasts. A camera whose browser is `fetching` is waited on for 60 s; `off` or `refused` is `none`.
- **A link that stops serving** (Revoke, expiry, Broken, a lost guest, Disconnect) aborts that link's load and
  waits for it before `GuestPreview.end` is called, so no load meets a port another process has taken; its
  Pending notes become `none`.
- **Make Task's pictures.** `applyFeedbackAnswer`'s Make Task copies, in its write, each closed note's
  picture row onto the new task (`insertTaskScreen` with the same file's facts), so the task carries the
  notes and their pictures. A note with no crop adds none.
- The desktop reads a crop as it reads any picture (`GET /screens/:screenId`); no route is added.
- Logs name a note by its id and the outcome: never its selector, route or text.

**State-table rows:** every row of "A note's crop".

**Tests.**

- **`pictures/playwright-camera.test.ts`,** extended with one test on its stand-in browser: `crop` asks the
  browser for the selector only as CSS (a selector `text=Delete` reaches it as `css=text=Delete`), answers null
  with a reason when the page lands off the origin, and makes a fresh context for the load. Value card:
  `why_new=untrusted input`; `no_claim`: that Chromium scrolls and clips, which step 1 saw by hand.
- The queue has no test of its own: task 8's e2e sees a note without a crop, and the hand check in task 9
  sees one with, on the card and on a made task.

**Spec:** "4.1 Push, pull and crops" (Crops); the old spec's "5.3" (the Studio takes the crops); "10.
Unknowns" row 12.
