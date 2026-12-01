# A Commit Directly task runs its full gate once, after review and the acceptance check pass

- **Date:** 2026-11-30
- **Amends:** `decisions/2026-10-30-changed-packages-check-per-step.md` (when the full gate runs for work with no ship)

## Decision

A task in a Commit Directly (`local`) project, outside a batch, whose project has a changed-packages check
(`finalCheck` is not null), checks each implement round with the step check alone. The full gate
(`gateCommand`) runs once, at the point the task would otherwise be Done:

- after the last read-only step (review, QA) approves, or ships at its round limit, in `finishApproved`;
- after the last implement step's check and acceptance check pass when no step follows it.

A full gate that passes marks the task Done, or lands its lane branch first. One that fails goes back as a
`fix`, with the gate's output, to the last implement step before the current one; the steps after it, the
review that passed included, go back to pending and run again on the fix, then the full gate runs again. A
gate failure counts against `attempt` like any gate failure, and its `step.changed` event carries no
`sentBackBy`, so the review figures don't count it as a reviewer's send-back.

A run left Verifying with its current step done is the full gate's, so a restart runs the full gate again
rather than the step check.

A project with no changed-packages check (its step check is the gate) and work in a batch (whose ship gate
runs once) check as before. Gates run the same on every account kind.

## Why

The full gate used to run after the last implement step's check and before any review. A review that sent the
work back sent it through implement, the step check and the full gate again, so a task with three review rounds
ran the full gate three or four times. On Ampsio on 2026-11-29 and 30 that was 27 `make gate` runs for 8
standalone tasks (about 3.4 a finished task), 17.1 minutes on average, 30.6 at the longest (a timeout), and 11
of them did not pass. With this order a task runs it once, plus once per full-gate failure.

Measure it from the project's database, before and after, as full-gate runs per finished standalone task:

```sql
SELECT count(*) * 1.0 / count(DISTINCT e.entity_id)
FROM events e
JOIN workstreams w ON w.id = e.entity_id
JOIN projects p ON p.id = w.project_id
WHERE e.type = 'gate.finished'
  AND json_extract(e.data, '$.command') = p.gate_command
  AND w.batch_id IS NULL
  AND w.state = 'DONE';
```

Turned down: running review again after a full-gate fix only when the fix changed more than the failing tests.
Telling that apart needs a reading of the fix's diff against the gate's failures, and keeping review is the safe
default; it costs a review session, not a gate.
