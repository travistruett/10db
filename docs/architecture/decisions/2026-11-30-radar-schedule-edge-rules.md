# Radar's schedule: pausing, Run Once Now and the time zone

- **Date:** 2026-11-30

## Decision

- Pause Radar (now the Radar Schedule switch, stored as `paused` and shown inverted: off is paused) stops the timer and nothing is made up while it is off. Resuming runs each topic that came due while
  it was paused once, as a restart does, and moves each next time on from then.
- Run Once Now on a draft is a `run_now` run that carries the draft's `topicId`, so its report stays with the
  topic once it is saved. Deleting a draft clears the link and keeps the run.
- The time zone a rhythm is read in is the Mac's, read once when the daemon starts. A change of zone takes effect
  at the next start; next times already stored are not recomputed.
- A scheduled run that throws before it starts still moves its topic's next time on, so a failure cannot make the
  timer fire again at once.

## Why

One rule for every missed time (run once, move on) is easier to say and to check than one for sleeping, pausing
and restarting. Linking the draft's first run to the topic keeps the first report where the builder will look for
it. Re-reading the zone at every timer would make a stored next time disagree with the rhythm that made it.
