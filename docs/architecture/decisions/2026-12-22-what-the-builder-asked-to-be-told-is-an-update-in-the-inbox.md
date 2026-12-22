# What the builder asked to be told is an update in the Inbox

- **Date:** 2026-12-22
- **Amends:** `decisions/2026-12-21-the-inbox-holds-decisions-and-factory-shows-the-same-ones.md` (the Inbox gains a
  second list beside the decisions),
  `decisions/2026-11-28-a-watchpoint-hold-is-derived-from-readings-and-answers-not-stored.md` (only a watchpoint set to
  Hold holds)
- **Supersedes:** `decisions/2026-12-06-leaving-the-report-marks-it-read.md`,
  `decisions/2026-11-30-the-watchpoint-read-acts-only-once-it-agrees-with-the-builder.md`

## Decision

The Inbox has three lists: Decisions, Updates and Resolved.

- **Updates** holds what the builder asked to be told of and need not answer: one row per watchpoint in each project,
  one per Radar report with something to act on or try, and one per project's questions a run went ahead on. Opening a
  row reads it, a new match brings it back unread, and Mark Unread and Mark All Read are there. Its unread count shows
  in the switch only; the sidebar badge, the title and the menu bar still count decisions alone.
- An update leaves by itself: a watchpoint's matches after 14 days, a Radar report after 30 days or once nothing in it
  is open. A finding that asks for a version the project already has is settled as Done without anyone acting.
- **A watchpoint has three levels.** Show lists a match in Updates. Review has a fresh reviewer read it first, and a
  concern leads its row in the reviewer's words. Hold raises a card in Decisions and keeps the pull request from
  merging. Ask is gone, and a stored `ask` reads as Show. The judge's read of an Ask match goes with it.
- A reviewer's warning no longer raises a card on a match nothing holds; it leads the update.
- **Waiting is gone as a list.** A question sent to someone else is the builder's, so it is at the end of Decisions,
  not counted.
- The Report pinned over Open is gone. Its watchpoint lines are Updates; its skipped calls, changed settings and plan
  use stay in Activity, the task and the night report's file.

## Why

A watchpoint and a Radar topic are the builder's own words for "tell me about this", so they are notifications the
builder wants, not noise. In the same list as decisions they made the Inbox look full of work; in Activity they were
lost among 10db's log; in the Report they were lines with no memory of which had been seen.

Ask raised a card that nothing waited on: a notification with buttons. The builder had already moved every watchpoint
to Show, and each of the matches of the eight days before this came at that level. A list with read marks does the
job without asking for an answer, and what needs an answer is Hold.

Turned down: a screen of its own beside the Inbox (one more place to check, for the same act of reading what is new);
one list with a filter (the badge would count news, or the rows would not match the badge); and one row per match (a
busy week of migrations is one subject, not twenty).
