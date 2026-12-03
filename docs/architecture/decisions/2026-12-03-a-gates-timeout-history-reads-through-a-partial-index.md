# A gate's timeout history reads through a partial index

- **Date:** 2026-12-03
- **Extends:** `decisions/2026-11-28-activity-and-rule-stats-read-notices-through-a-partial-index.md`

## Decision

- Migration 0156 adds `events_gate_finished_idx`, a partial index on `events(seq) WHERE type = 'gate.finished'`.
  It is an index only, with no column or row changes.
- `passingGateDurations` (`packages/db/src/store/gate-history.ts`), which the gate timeout asks, walks it newest
  first. It states the type through the literal term `isFinishedGate`, `type = 'gate.finished'` written into the
  SQL, the same term the index's WHERE is built from in `schema.ts`.
- No other reader changes. `lane-times` reads `gate.started` and `gate.finished` by entity with `type IN (…)`, which
  does not imply the index's WHERE, and stays on `events_entity_idx`.

## Why

- **The read scanned the whole log.** It filtered `type` and JSON fields of every event.
- **Partial, not full.** No table has planner statistics (10db never runs ANALYZE), so a full index on `type` can
  draw by-entity readers off `events_entity_idx`. A partial index is usable only by a query whose WHERE implies
  `type = 'gate.finished'`.
- **Measured.** A synthetic log of 250,000 events (5,000 of them `gate.finished`, four projects, no ANALYZE), median of
  20 runs, `passingGateDurations`'s SQL for a command that mostly passes and for one that never does:

  | Read                | Before | After |
  | ------------------- | ------ | ----- |
  | Command that passes | 8.51   | 2.74  |
  | Command with no run | 8.41   | 2.87  |

  EXPLAIN QUERY PLAN for the other readers (a by-entity read by type, the lane-times `IN` read, the notice
  index read, a bare bound type of another kind) is the same before and after. The read now costs the log's
  `gate.finished` events, not the log's events.

- **Turned down:** a full `events(type, seq)` index; and an expression index on the JSON fields, which would grow
  every `gate.finished` write for a read that already costs a few milliseconds.
