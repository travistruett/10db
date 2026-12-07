# A scheduled Radar run is held by the daily ceiling and runs once after a restart

- **Date:** 2026-11-30

## Decision

Spec: `~/Agents/notes/10db/specs/2026-11-30-10db-radar-design.md`, "M2".

- One daemon timer sits at the earliest `next_due_at` of an active topic and re-arms when a topic or Settings ›
  Radar changes. Pause Radar clears it (the switch is now Radar Schedule: off is `paused`).
- A topic whose time passed while the daemon was down runs once at start. Its next time is the rhythm's first time
  after now (an every-other-week rhythm skips the week after the run), so no missed occurrence is made up.
- A topic whose last run is still going is skipped and its next time moves on.
- A scheduled run is 10db's own work: its session is flagged `selfStarted`, `selfStartedToday` counts a
  conversation's session under the conversation's project, and a topic whose first project has reached the day's
  ceiling is not started: it posts one Activity notice and tries again the next local day at its time of day.
  Research It and Run Now are the builder's own and are never held.
- The next time is moved on before the run starts, so a crash while starting cannot make it run twice.

## Why

Counting alone would never stop a run and holding alone would not count one, so both are needed for the ceiling
to mean anything; each is a few lines over what the ceiling already does. Running a missed topic once keeps a
Mac that sleeps overnight from burying the builder in catch-up reports, and the delta in the next report covers
what the missed days held. Moving the time on first trades a lost run for never a double one, and the builder
can press Run Now.
