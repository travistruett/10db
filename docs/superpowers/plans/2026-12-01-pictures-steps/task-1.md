# Task 1: live data and clock text are not a change

**Size:** Feature, Core review (the verdict). **Branch:** `fix/pictures-live-noise` from `origin/main`, its own
worktree and pull request, landing before milestone 3. One implementer, end to end.

**Why.** The first real verdict ("Board: UI work", `/board`, 1440x900) was `changed` from live data only: a count
751→753, a status dot's colour (its link's name "Factory Your Mac is very busy" → "Factory New work is waiting"), "step
4 of 5" → "3 of 5", a column count 2→1, and the task's own card leaving a column. Ampsio shows the same with dates
and greetings ("Friday, November 27" → "Saturday, November 28", "Good evening" → "Good morning"), which the fixed
page date cannot catch because the server renders them.

## The rule

**Declared live:** role `timer` or `marquee`, a `<time>`, or an element carrying `data-10db-live` (the opt-in a project
uses to mark a live region; documented in `apps/daemon/src/pictures/AGENTS.md`). Role `status`, role `log` and
`aria-live` are **not** declared live: 10db's UI uses them for ordinary notices, and they would hide real changes.

**Live text.** `liveForm` normalises a line: greetings (`good morning|afternoon|evening|night`), weekday and month names
(full and three-letter, on word boundaries, so "Mar" in "Market" stays), runs of digits with their `,` `.` `:`
separators, `am`/`pm`, relative words (`today`, `yesterday`, `tomorrow`, `just now`) and plural time units after a
number (`1 minute` / `5 minutes`), case-folded. English only. Within a hunk, a removed line is live when any added line
has the same `liveForm` (and the other way round): `liveLinePair`. Live lines are no change.

**Declared text is stripped from names.** Before diffing, each snapshot has its own shot's `declaredTexts` removed from
every line's accessible name and text, and the lines under a `timer` or `marquee` role line dropped. This is how the
status dot's link stays the same: its live child's text ("Your Mac is very busy") is cut from the link's name in both
snapshots, so `link "Factory"` equals `link "Factory"`. Confirm it once, after the change, with a real `ariaSnapshot` of
10db's rail (`factory-status.tsx` tagged) and say in the pull request what the link line reads.

**Pixels.** The shot records `liveBoxes` through 10db's own fixed script (`LIVE_TEXT_SCRIPT`, run beside `pageKept`,
never page code): in document coordinates, first every declared-live element (`declared: true`), then each element
whose own text matches a candidate pattern (a digit, a month or weekday, a greeting, a relative word); at most
`LIVE_BOXES_MAX` (so the cap never cuts a declared box), text cut to 200. `liveMasks` masks every declared box of
either side, and a before box and an after box whose `liveForm` texts are equal, whose raw texts differ and whose boxes
overlap or lie within 32 px. The masks are painted into pixelmatch's `ignoreMask` alongside the motion cells, in both
`comparePictures` (the verdict) and `comparePages` (the composite), so a changed pixel inside one is never counted.
The viewport shot is at scroll 0, so document coordinates serve both.

Turned down: judging by the task's diff (text not in the diff is data). It would also catch the status label and the
moved card, but it hides behaviour fixes whose effect is data (a filter or sort fix makes rows appear whose text is in
no diff), and it needs diff text of committed and uncommitted work handed into `pictures/`. Write this in the decision.

10db's own UI: `apps/desktop/src/shell/factory-status.tsx` puts `data-10db-live` on the element holding the dot and its
label.

## Files

- `packages/contracts/src/task-screens.ts`: `LiveBox`, `LIVE_BOXES_MAX` (quoted in the index's Interfaces).
- `packages/db/src/schema.ts` (`task_screens.live_boxes`, json `LiveBox[]`, not null, default `[]`), the task-screens
  store (`liveBoxes` on the row, written by `keepScreen`'s insert, parsed back with zod). Run
  `pnpm --filter @10db/db generate --name task_screens_live_boxes` and commit the new migration (forward-only; never
  regenerate the baseline). `docs/architecture/db-storage.md`. The pull request is the only open one adding migrations
  when it opens; if `main` takes the number first, renumber as task 10 says.
- `apps/daemon/src/pictures/live-text.ts` (new): `LIVE_TEXT_SCRIPT`, `liveForm`, `liveLinePair`, `liveMasks`,
  `declaredTexts`, `LiveMask`.
- `apps/daemon/src/pictures/camera.ts`: `Shot.liveBoxes`; `refusedCamera` answers `[]`.
- `apps/daemon/src/pictures/playwright-camera.ts`: `pageKept` also evaluates `LIVE_TEXT_SCRIPT` (zod-parsed through
  `z.array(LiveBox).max(LIVE_BOXES_MAX)`, `[]` on any failure); every other `Shot` it builds answers `[]`.
- `apps/daemon/test/fake-camera.ts`: answers `liveBoxes: []` (or what a test gives it).
- `apps/daemon/src/pictures/aria-caption.ts`: `ariaWords` and `ariaCaption` take the trailing `live` texts; strip
  declared texts and drop `timer`/`marquee` subtrees (keep each line's indent until then); skip live pairs per
  `liveLinePair`.
- `apps/daemon/src/pictures/picture-diff.ts`: the trailing `live` parameter, painted into the ignore mask beside
  `ignoreMaskOf(motion, …)`.
- `apps/daemon/src/pictures/verdict.ts` (`textChanged`, `compared`) and `composite.ts` (`changeOf`): pass
  `liveMasks(before.liveBoxes, after.liveBoxes)` and each side's `declaredTexts` to `ariaWords`/`ariaCaption`.
  `pictures.ts`'s `judged a picture` log line gains `live` (lines and masks set aside).
- `apps/daemon/src/pictures/pictures.ts` `capture`: keeps `shot.liveBoxes` in `ScreenToKeep`.
- `apps/desktop/src/shell/factory-status.tsx`: `data-10db-live`.
- Docs: `apps/daemon/src/pictures/AGENTS.md` (the verdict bullet: what is set aside; `data-10db-live`), a new decision
  file in `docs/architecture/decisions/`, named `2026-12-01-a-verdict-sets-aside-live-text` (with `.md`), amending the
  decision file `2026-11-30-destinations-post-a-tasks-stored-picture-verdict` there, and spec §2.3 one sentence naming
  it.

## Interfaces

Implements `LiveBox`, `LIVE_BOXES_MAX`, `Shot.liveBoxes`, `LIVE_TEXT_SCRIPT`, `liveForm`, `liveLinePair`,
`liveMasks`, `declaredTexts`, and the `live` parameter of `comparePictures`, `comparePages`, `ariaWords` and
`ariaCaption`, exactly as the index's Interfaces quote them.

## States handled

Spec §2.5's rows are unchanged. A row kept before this change (`live_boxes` `[]`) compares as today: only the text
rule applies.

## Tests (core: the verdict's rule table)

`apps/daemon/src/pictures/live-text.test.ts`, one table test: live pairs (751 tasks/753 tasks; Friday, November
27/Saturday, November 28; Good evening/Good morning; 3 minutes ago/5 minutes ago; 10:42 AM/10:45 AM; step 4 of 5/step
3 of 5); not live (New/Create Invoice; Draft/Sent; Save/Save 2; 2 items/2 tasks; Market/Marked); the link with a
live child (`link "Factory Your Mac is very busy"` → `link "Factory New work is waiting"` with those declared texts
words nothing, through `ariaWords`); and through `comparePictures`, a changed pixel inside a paired mask counts nothing
while one outside it counts. Prove it red first. Value card: `protects=a page's live counts, dates, greetings and
declared live regions never make a change; fails_when=the live rule, the name stripping or the mask drops;
why_new=core: the verdict's rule table; no_claim=the page script finds the boxes`.

Extend `browser.live.test.ts`'s composite case (`keeps the whole page and its text…`): its page gains a counter and a
`data-10db-live` element, and the shot's `liveBoxes` names both, the declared one first. No new case.

## Spec

§2.3 "The verdict, made once"; §3.2 "A caption from the text".
