# The judge call log keeps each call's stored input for 7 days

- **Date:** 2026-11-28

## Decision

At start-up and once a day after, the daemon clears the stored input (`judge_calls.state`) of every call older than
7 days, leaving the column an empty string, and deletes calls older than 30 days as before. A cleared call keeps its
decision, model, question, answer, confidence, probabilities, outcome, attempts, cost, times, run, task, precedent
and program key. Clearing and deleting run 25 rows per write with a turn of the event loop between writes, so no
write holds the daemon's thread for more than a few milliseconds (measured at 20 ms for the first, cold batch and
2 ms on average over 5,000 calls of 19 KB). A stop ends the run between batches.

The space is given back to the file. The first run puts the database in incremental-vacuum mode, which SQLite
switches only by rewriting the file (`VACUUM`); it runs once, before the daemon listens and after the inputs are
cleared so it copies less (119 ms for a 104 MB file that was 80% free), and then rebuilds both knowledge search
indexes, since a rewrite may renumber the implicit rowids they are keyed on. Every later run hands free pages back
with `PRAGMA incremental_vacuum` in steps of 256 pages (at most 6 ms each). No migration: `state` stays `NOT NULL`
and an empty string means cleared, which no real input is.

Readers of `state` all go through `commandOfState`, which answers null for an empty or unreadable state:
`listUnclearLimitCalls` and `listPrecedentStops` report the call with no command, and `lastAllowedByPrecedent`
leaves it out. `GET /judge/calls` never carried `state`.

## Why

`judge_calls` was 117 MB of a 270 MB database, 95 MB of it `state` (task text and a capped diff), and rows were
pruned only at start-up and after 30 days. The log's statistics and the Decisions page read the answer, outcome,
cost and times, never the input. A few readers do use the input of an older call and degrade without failing: the
precedent candidates (`trust/precedent-candidates.ts`, a 14-day window) show no examples for a call older than
7 days, and `lastAllowedByPrecedent` and the precedent card (`inbox/precedent-card.ts`) show it as
"(unreadable)". Those readers are left as they are.

Turned down:

- **A full `VACUUM` each day.** It holds the only writer for the length of a rewrite of the whole file.
- **Deleting calls at 7 days.** The builder asked to keep the rest of the row for the Decisions statistics, which
  count 30 days.
