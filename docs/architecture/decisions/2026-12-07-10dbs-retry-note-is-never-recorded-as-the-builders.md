# 10db's retry note is never recorded as the builder's

- **Date:** 2026-12-07

## Decision

A failed run's card starts its try-again note with 10db's text, which quotes a gate's output, a review's
findings or a session's own words. When the card is answered, the daemon splits the note it was sent:

- Only what the builder wrote is recorded: in the card's answer and as Builder evidence. A line counts as 10db's
  when all of its words, or any four of them in a row, stand in the note the card started with.
- The rest is briefed to the retried step as information, saying that 10db wrote it and that it is neither the
  builder's instruction nor permission. It is kept in `app_settings`, not as evidence.
- A retry with no words of the builder's carries what a retry with no note carries: the handoff, the gate's
  output or the review's notes.

## Why

Every judge of a lane's calls reads a Builder note as the builder's words. A prefill sent unchanged would let
a line a lane or a reviewer wrote stand as the builder's permission. It would also replace the handoff or the
gate's output with a shorter summary of them.

The split errs towards 10db's side: a builder who edits inside a quoted line has that line read as 10db's, and
it still reaches the lane. A word-level diff was turned down, since it can drop a word such as "not" and turn
round what a judge reads. A new evidence kind was turned down, since an older daemon would fail to read it.
