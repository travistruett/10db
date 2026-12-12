# The judge picks what a failed check does

- **Date:** 2026-12-11

## Decision

- A failed step check or full gate that is the run's own, with tries left, is asked of the judge (`step_failure`)
  before the work goes back: retry, step up a model, or ask the builder? One `choose` call per failure, on the
  unattended budget, on by default at the 0.8 floor.
- `retry` sends the fix to the same model. `step_up` sends it one model profile up, where there is one.
  `ask_builder` fails the run as `gate_failed` with the out-of-tries card and its answers; the card says the
  judge chose to ask, and recommends no answer.
- Off, not ready, a fallback or an answer below the floor steps up, as without the judge.
- The judge never adds a try: past the fix limit it is not asked.
- Not asked: a check that never ran because the run lost a migration; a failure that is not the run's own; a
  Review or QA rejection (`finding_sort` and the round limits).
- It reads the task's title, description and criteria, the model and effort that ran, the command, its exit,
  the failing checks and tests, an error line of each earlier failed check, and the end of the output, fenced
  as data.
- A call is a `judge_calls` row: its answer as `acted` or `below_floor`, or the fallback. A call a stop cut
  short is `stopped`. It is asked before the gate's evidence is written, so a shutdown during it leaves nothing
  and recovery runs the check again.
- Every account kind answers it: API accounts directly, and Claude and ChatGPT plan logins in a session.

## Why

A failed check was always sent back one model up until the tries ran out. A small error does not need a
stronger model, and a missing credential or a task that contradicts itself is not fixed by any, so each try
was spent before the builder heard of it. Sizing already puts such questions to a judge.

Turned down: a new card kind (the out-of-tries card's answers are the ones needed); letting the judge give
tries past the limit (the limit is what bounds an unattended run).
