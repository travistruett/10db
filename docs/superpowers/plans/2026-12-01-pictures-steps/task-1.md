# Task 1: live data and clock text are not a change

**Size:** Feature, Core review (the verdict). **Branch:** `fix/pictures-live-noise` from `origin/main`, its own
worktree and pull request, landing before milestone 3. One implementer, end to end.

**Why.** The first real verdict ("Board: UI work", `/board`, 1440x900) was `changed` from live data only: a count
751→753, a status dot's colour (its link's name "Factory Your Mac is very busy" → "Factory New work is waiting"), "step
4 of 5" → "3 of 5", a column count 2→1, and the task's own card leaving a column. Ampsio shows the same with dates
and greetings ("Friday, November 27" → "Saturday, November 28", "Good evening" → "Good morning"), which the fixed
page date cannot catch because the server renders them.

## The rule

A text change is **live** when either:

1. its removed and added line are equal once `liveForm` has normalised both: greetings (`good morning|afternoon|
   evening|night`), weekday and month names (full and three-letter), runs of digits with their `,` `.` `:`
   separators, `am`/`pm`, relative words (`today`, `yesterday`, `tomorrow`, `just now`) and plural time units after a
   number (`1 minute` / `5 minutes`), case-folded; or
2. the line sits in what the page declares live: a `status`, `timer`, `marquee` or `log` role line and the lines
   indented under it (the aria snapshot shows roles, not `aria-live`).

A live text change is set aside by `ariaWords` (so `textChanged` and the caption skip it). For the pixels, the shot
records `liveBoxes`: 10db's own fixed script (`LIVE_TEXT_SCRIPT`, run beside `pageKept`, never page code) lists, in
document coordinates, each element whose own text matches a candidate pattern (a digit, a month or weekday, a
greeting, a relative word), and each declared live element (`[aria-live]:not([aria-live="off"])`,
`[role=status|timer|marquee|log]`, `time`) with `declared: true`; at most `LIVE_BOXES_MAX`, text cut to 200. At compare
time `liveMasks` pairs a before box and an after box whose `liveForm` texts are equal, whose raw texts differ and whose
boxes overlap or lie within 32 px, and masks both boxes; every declared box of either side is masked. Masks are padded
to the 16 px grid. `outsideLive` drops a cluster that lies wholly inside one mask. The viewport shot is at scroll 0, so
document coordinates serve both `comparePictures` (the verdict) and `comparePages` (the composite).

Turned down: judging by the task's diff (text not in the diff is data). It would also catch the status label and the
moved card, but it hides behaviour fixes whose effect is data (a filter or sort fix makes rows appear whose text is in
no diff), and it needs diff text of committed and uncommitted work handed into `pictures/`. Write this in the decision.

10db's own UI: `apps/desktop/src/shell/factory-status.tsx` wraps the dot and its label in an element with
`role="status"`, so its pixels and text are declared live (a correct role for a load indicator).

## Files

- `packages/contracts/src/task-screens.ts`: `LiveBox`, `LIVE_BOXES_MAX` (quoted in the index's Interfaces).
- `packages/db/src/schema.ts` (`task_screens.live_boxes`, json `LiveBox[]`, not null, default `[]`), the task-screens
  store (`liveBoxes` on the row, written by `keepScreen`'s insert, parsed back with zod), `docs/architecture/db-storage.md`.
  Regenerate the baseline after the final merge of `main` (`packages/db/AGENTS.md`), only while no other open pull
  request adds migrations.
- `apps/daemon/src/pictures/live-text.ts` (new): `LIVE_TEXT_SCRIPT`, `liveForm`, `liveLinePair`, `liveMasks`,
  `outsideLive`, `LiveMask`.
- `apps/daemon/src/pictures/camera.ts`: `Shot.liveBoxes`; `refusedCamera` answers `[]`.
- `apps/daemon/src/pictures/playwright-camera.ts`: `pageKept` also evaluates `LIVE_TEXT_SCRIPT` (zod-parsed through
  `z.array(LiveBox).max(LIVE_BOXES_MAX)`, `[]` on any failure); every other `Shot` it builds answers `[]`.
- `apps/daemon/test/fake-camera.ts`: answers `liveBoxes: []` (or what a test gives it).
- `apps/daemon/src/pictures/aria-caption.ts`: `ariaWords` drops declared-live subtrees before diffing (keep the indent
  until then) and skips a removed/added pair `liveLinePair` calls live.
- `apps/daemon/src/pictures/picture-diff.ts`: the trailing `live` parameter on `comparePictures` and `comparePages`.
- `apps/daemon/src/pictures/verdict.ts` and `composite.ts`: pass `liveMasks(before.liveBoxes, after.liveBoxes)`.
  `pictures.ts`'s `judged a picture` log line gains `live` (clusters and lines set aside).
- `apps/daemon/src/pictures/pictures.ts` `capture`: keeps `shot.liveBoxes` in `ScreenToKeep`.
- `apps/desktop/src/shell/factory-status.tsx`: `role="status"`.
- Docs: `apps/daemon/src/pictures/AGENTS.md` (the verdict bullet: what is set aside), the decision
  a new decision file in `docs/architecture/decisions/`, named `2026-12-01-a-verdict-sets-aside-live-text` (with `.md`) (amends
  `decisions/2026-11-30-destinations-post-a-tasks-stored-picture-verdict.md`), spec §2.3 one sentence naming it.

## Interfaces

Implements `LiveBox`, `LIVE_BOXES_MAX`, `Shot.liveBoxes`, `LIVE_TEXT_SCRIPT`, `liveForm`, `liveLinePair`,
`liveMasks`, `outsideLive`, and the `live` parameter of `comparePictures` / `comparePages`, exactly as the index's
Interfaces quote them. Calls `ariaWords(before: string, after: string): string[]` unchanged in signature.

## States handled

Spec §2.5's rows are unchanged. A row kept before this change (`live_boxes` `[]`) compares as today: only the text
rule applies.

## Tests (core: the verdict's rule table)

- `apps/daemon/src/pictures/live-text.test.ts`, one table test: live pairs (751 tasks/753 tasks; Friday, November
  27/Saturday, November 28; Good evening/Good morning; 3 minutes ago/5 minutes ago; 10:42 AM/10:45 AM; step 4 of 5/
  step 3 of 5) and not live (New/Create Invoice; Draft/Sent; Save/Save 2; 2 items/2 tasks); and through `liveMasks` +
  `outsideLive`: a cluster inside a paired box dropped, one straddling it kept, one inside a declared box dropped.
  Prove it red first. Value card: `protects=a page's live counts, dates and greetings never make a change;
  fails_when=the live rule or the mask drops; why_new=core: the verdict's rule table; no_claim=the page script finds
  the boxes`.
- Extend `browser.live.test.ts`'s composite case (`keeps the whole page and its text…`): its page gains a counter and a
  `role="status"` element, and the shot's `liveBoxes` names both. No new case.

## Spec

§2.3 "The verdict, made once"; §3.2 "A caption from the text".
