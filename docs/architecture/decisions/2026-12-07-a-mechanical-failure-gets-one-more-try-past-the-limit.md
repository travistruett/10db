# A mechanical failure gets one more try past the fix limit, with no card

- **Date:** 2026-12-07

## Decision

- A gate that fails past the fix limit gets one more session, once a run, when every failing check is a
  formatter, a linter or a test of a notes file's word budget. A gate that timed out gets none.
- A step's merge sessions may go one past the fix limit. Conflict markers of a new base merge, which no session
  has seen, get one send beyond that.

## Why

These failures have one obvious answer, so a card asked the builder only to press Try Again. A new merge is
10db's doing and not a failed attempt of the step's. Both stay bounded, so a lane that cannot fix them still
ends with a card.
