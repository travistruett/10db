# Task 4: step frames and the GIF (pure)

**Size:** Core (agent text drawn into a signed-in page). Pure code; no Playwright.

## Files

- `apps/daemon/package.json`: `"gifenc": "1.0.3"` (MIT, latest stable, exact pin). If it ships no types, add
  `apps/daemon/src/pictures/gifenc.d.ts` declaring only `GIFEncoder`, `quantize` and `applyPalette` as used.
- `apps/daemon/src/pictures/story-frames.ts` (new):
  - `zoomWindow(target, viewport)`: the target's box padded `ZOOM_PAD`, grown to at least `GIF_WIDTH`x`GIF_HEIGHT`
    and to 16:10 around the box's centre, grown further when the box is bigger, then moved (not shrunk) to lie inside
    the viewport, and cut to it last. A null target (a `press` with none, a `goto`) or a viewport under 800x500 gives
    the whole viewport. Whole CSS pixels.
  - `outlineHtml(target)` and `captionBarHtml({ n, of, caption, window })`: fixed-position HTML for
    `page.screencast.showOverlay`. The caption bar sits under the picture's content, inside `window`'s bottom edge, its
    height and font scaled by `window.width / GIF_WIDTH` so it reads the same after scaling; `n` null draws "Result".
    The caption is agent text: escape `& < > " '` and build no attribute from it; numbers are formatted, not
    interpolated as strings. Pattern: the research's `captionHtml` and `outlineHtml` (record.mjs).
  - `stepGif(frames)`: each frame (`DecodedPicture`, any 16:10 size, or the whole window) scaled by area averaging
    to `GIF_WIDTH` wide (the whole-window case: to at most `GIF_WIDTH` wide, every frame the same size), encoded with
    gifenc (`quantize(data, 256)`, `applyPalette`, `writeFrame(…, { palette, delay, repeat: 0 })`), the first frame
    `RESULT_FRAME_MS`, the rest `STEP_FRAME_MS`, looping. Throws a typed `StepGifError` when frames differ in size.
    The 3 MB check is the caller's.
- `apps/daemon/src/pictures/AGENTS.md`: one line naming `story-frames.ts` and its escape rule.

## Interfaces

Implements `GIF_WIDTH`, `GIF_HEIGHT`, `GIF_MAX_BYTES`, `STEP_FRAME_MS`, `RESULT_FRAME_MS`, `ZOOM_PAD`, `Box`,
`zoomWindow(target: Box | null, viewport: ScreenViewport): Box`, `outlineHtml(target: Box): string`,
`captionBarHtml(input: { readonly n: number | null; readonly of: number; readonly caption: string; readonly window: Box }): string`,
`stepGif(frames: readonly DecodedPicture[]): Uint8Array`. Calls `DecodedPicture` from `picture-diff.ts`.

## States handled

"Replaying | … the GIF is over 3 MB" (the caller compares the result with `GIF_MAX_BYTES`).

## Tests (core: a pure rule table, and escaping agent text into a signed-in page)

`apps/daemon/src/pictures/story-frames.test.ts`, one table test: `zoomWindow` for a small box mid-window (800x500
round it), a box near the right edge (moved in, not cut), a box bigger than 800x500 (grown, 16:10), a 375x812
viewport (whole window); and `captionBarHtml` with the caption `<img src=x onerror=alert(1)>"` holds no `<img`. Prove
it red first. Value card: `protects=the zoom window rule and caption escaping; fails_when=a window leaves the
viewport or a caption becomes markup; why_new=core: pure rule table and agent text in a signed-in page;
no_claim=what Playwright's overlay does with the HTML (the live case checks that)`.

## Spec

§4.2 "Rehearsal and replay" (as amended by task 2).
