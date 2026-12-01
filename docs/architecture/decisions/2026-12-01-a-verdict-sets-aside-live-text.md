# A verdict sets aside live text: counts, dates, greetings and declared live regions

- **Date:** 2026-12-01
- **Amends:** `decisions/2026-11-30-destinations-post-a-tasks-stored-picture-verdict.md`

## Decision

A route's verdict (`same` or `changed`) no longer counts live text as a change, in its pixels or its words.

- **Declared live:** an element with role `timer` or `marquee`, a `<time>`, or `data-10db-live` (the opt-in a
  project uses to mark a live region; 10db's own Factory status dot carries it). Role `status`, role `log` and
  `aria-live` are not declared live: 10db's UI uses them for ordinary notices, and they would hide real changes.
- **Words:** each snapshot has the union of both shots' declared texts cut from every line's accessible name and
  text, and the lines under a `timer` or `marquee` dropped. Within a changed run of lines, a removed line and an
  added line with the same `liveForm` (greetings, weekday and month names, runs of digits, `am`/`pm`, relative
  words; the noun right after a number in singular or plural; English only) are live and are no change, but
  only when the live words themselves differ: a wording fix around an unchanged number ("1 tasks" to "1 task")
  is a change. A declared text is cut from a line only when it is at least four characters with a non-digit, or
  is the line's whole name, so a short declared "5" never cuts a digit out of "Save 5".
- **Pixels:** a shot keeps `liveBoxes` (`task_screens.live_boxes`), found by 10db's own fixed page script. The
  verdict masks each declared box that a declared box of the same place and size in the other shot matches (see the
  limits below), and a before box and an after box whose `liveForm` is equal,
  whose texts differ and that lie within 32 px of each other, in `comparePictures` and in the composite's
  `comparePages`.
- **Limits on a declaration:** the page being pictured is written by the lane, so a lane could declare the element
  it changed live and read "Looked the same". A declared box masks, and its text is cut, only when a declared box
  is the same region in the other shot (overlap of at least half of the area the two cover together, so a container
  or a speck inside one is not it; a paired live text must also be within a factor of two in area): a declaration only the after has
  masks nothing. Boxes are cut to the picture and one over 25% of it is dropped; when all masks (declared and
  paired text) cover over 30% of it (each point counted once), none applies. A declared text over 60 characters is never cut.
  A lane that declares a region live in both shots from the start can still hide
  a change inside it; the limits keep that to a small region.
- A row kept before this change has no boxes and compares as before.

Accepted gap: a change whose only visible effect is a number, date or weekday (a calculation, pagination or
off-by-one fix) is set aside, so the route reads "Looked the same".

Turned down: judging by the task's diff (text not in the diff is data). It would also catch the status label and
a card that moved, but it hides behaviour fixes whose effect is data (a filter or sort fix makes rows appear
whose text is in no diff), and it needs the diff text of committed and uncommitted work handed into `pictures/`.

## Why

The first real verdict ("Board: UI work", `/board`) was `changed` from live data alone: a count 751 to 753, a
status dot's colour, "step 4 of 5" to "3 of 5", a column count 2 to 1. The fixed page date cannot catch dates
and greetings a server renders. A task's own card leaving a column is still a change in the words; that miss is
accepted.
