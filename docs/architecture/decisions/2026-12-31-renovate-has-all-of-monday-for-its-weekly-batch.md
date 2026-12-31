# Renovate has all of Monday for its weekly batch

- **Date:** 2026-12-31
- **Amends:** decision G7

## Decision

`renovate.json`'s schedule is `on monday` (Pacific) instead of `before 6am on monday`. The rest of G7 stands: one
pull request for every non-major update, majors on approval, a release used only once it is 3 days old, and
security fixes outside the schedule.

## Why

Mend, which hosts Renovate, picks when it runs, and a run outside the window opens nothing until the next week. On
Monday 28 December no batch opened although updates were waiting: the Dependency Dashboard did not change between
21:02 on Sunday and 08:52 on Monday, both outside the six-hour window. That the window was missed is read from
those times; Mend's own log was not checked.

- **Running at any time** was turned down: it brings back a pull request on most days.
- **Ticking the batch's box on the dashboard** opens a missed week by hand, but someone has to notice it.
