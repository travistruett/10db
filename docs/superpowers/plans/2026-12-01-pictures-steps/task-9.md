# Task 9: destinations post the GIF

**Size:** Feature inside the Core milestone (what leaves the Mac is already decided by task 8).

## Files

- `apps/daemon/src/delivery/pr-pictures.ts`:
  - `PagePicturePair.verdict` widens from `Changed | AfterOnly` to `PictureVerdict`, since a GIF can stand for a
    `same` or `unsettled` route; every reader of it (`postedImages`, `pictureNotes`, `picturesSection`, the Slack and
    Linear text) handles the wider type, exhaustively.
  - `PlannedComposite.format`; a composite's file name takes its format's extension (`1-settings-steps.gif` for a
    GIF, `…-change.png` as today).
  - `picturePlan`: a route whose composites hold a GIF posts that GIF as its one image, whatever its verdict (a
    `same` or `unsettled` route included), with `verdict` kept as the route's and `before`/`after` as today for the
    fallback; a route with no GIF is planned as today.
  - `postedImages`: a GIF's label is "`/route`: steps" (with its first caption when it has one), its title as today,
    its alt "Steps on /route, the result first".
  - `pictureNotes`: a route shown by a GIF is left out of `same`, `afterOnly` and `loading`; `stepsFailed` lists each
    route whose `steps.shown` is false, with `failedStep` and `why`.
  - `noteLines`: "Steps on `/route`: step 3 failed: <why>" (or "Steps on `/route` were not shown: <why>" with no
    step). `why` is the sentence `STORY_FAILURE_TEXT` gives for the stored `StoryFailure` key, never free text.
- `apps/daemon/src/delivery/slack-picture-text.ts`: the same line in the Slack words.
- `apps/daemon/src/linear/reporter-agent-upload.ts` (`PICTURE_CONTENT_TYPE`) and `linear/reporter-writer.ts:132`:
  the content type follows the file name (`image/gif` for `.gif`, else `image/png`).
- Slack (`slack/client.ts` upload) needs no change: the name carries `.gif`. The PR's pictures branch commits the
  file under its name and `picturesSection` links it as today. The Slack cap of 3 lands in `fix/slack-three-pictures`;
  merge `main` first if it has landed.
- `apps/daemon/AGENTS.md`: the Slack pictures bullet names the GIF and the steps line.

## Interfaces

Implements `PlannedComposite.format: PictureFormat`, `PagePicturePair.verdict: PictureVerdict` and
`PictureNotes.stepsFailed`; `picturePlan(pages: readonly PageScreens[]): PagePicturePair[]` keeps its signature. Calls
`listPictureComposites(db: DbReader, taskId: TaskId): PictureCompositeRow[]` (rows now with `format`),
`RoutePictureVerdict.steps`.

## States handled

"Replaying | Every step plays …" (the GIF posted) and "Replaying | A step fails …" (the fallback image and the line), as
destinations see them.

## Tests

Extend `apps/daemon/src/delivery/pass-pr.test.ts`'s case "is named in a line, and only the page that changed is
pictured in Slack, as one image" (the escaped bug's wiring test): the task also reports a story on a route that looks
the same; the fake camera's scripted replay plays it; the Slack upload names one `.gif` for that route and the
changed route's PNG composite as before, and "Looked the same" no longer names the story's route. Then a second
scripted replay failing at step 2 posts the PNG and the "step 2 failed" line. Value card (amend the case's commit):
`protects=a replayed story is posted as its GIF once, and a failed one falls back with its step; fails_when=the
replay, its keep or the plan drops the GIF or posts it twice; why_new=core: what leaves the Mac, through the
verdict's wiring; no_claim=Playwright plays it (the live case)`.

## Spec

§3.3 "One image everywhere, grouped"; §4.2 "Rehearsal and replay"; §4.3 (settled: Slack 3 tiles, GIF autoplay).
