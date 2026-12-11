# The judge puts two ready tasks in one pull request at Auto-start

- **Date:** 2026-12-11
- **Amends:** `decisions/2026-12-10-tasks-started-together-share-a-pull-request.md` (Auto-start is no longer
  unchanged) and `decisions/2026-12-07-free-lanes-pull-the-next-ready-task.md` (one task a pass)

## Decision

- A judge decision, `ship_together` (Settings › Decisions, "One Pull Request or Two"), on by default at the usual
  floor. Only Auto-start asks it: a Start of several tasks already groups them by rule, and starts made one at a
  time still give one pull request each.
- Rules go first (`delivery/ship-together.ts` `shipPartners`). The project delivers by pull request. The two tasks
  both work in a separate copy, both group by the rule for tasks started together, land the same way and are in no
  landing group; they are not of one goal and neither would join its goal's open batch; the builder has split
  neither; and the second could be pulled now.
- The question is about the task Auto-start is about to pull and the next Ready task the rules allow: one partner,
  one call. At the floor, both start in one start, so one batch and one pull request, and count as two of the day's
  limit; it is asked only while two remain. Below the floor, on a fallback or with the judge off, the first starts
  alone.
- The question runs off the scheduler tick, and that project's pull waits for the answer.
- Each call is a `judge_calls` row with its answer (`one_pull_request` or `apart`). An answer to group that is never
  applied (the next task changed, Auto-start went off, the daemon stopped, the start was refused at once) is
  `stopped`.
- The task drawer says which task it ships with and offers Split while the batch is cutting or open, the other task
  is still in it and this task's run has committed nothing and is not done. Split starts the task again in a batch
  of its own, records the call as `overridden` and pins the task: it is never grouped by the judge again.
- Split cancels a run that has not ended first. A failed run can't be cancelled, so it is left behind as when a task
  starts over: its cards close and the shared batch stops waiting on it once the new run's cut ends.
- The grouping and the pin are app settings (`ship-together:<task id>`, `ship-together-split:<task id>`), so there
  is no migration.
- An API account answers directly and a Claude or ChatGPT plan login in a one-shot session, as for the other
  decisions. With no judge on any of them, Auto-start pulls one task at a time as before.

## Why

Auto-start takes one task at a time, so two small Ready tasks cost two CI runs, two reviews and two self-updates,
and goals, the only way a later start joins a batch, are rarely set. Nobody ticked these two together, so unlike a
multi-task Start a rule alone would bundle unrelated work; a model reads whether one review covers both.

The costs: one slow or failed task delays the shared pull request, and Auto-start waits on the answer, up to a
minute on a plan login. A split after the run has begun starts it again from the base: what it had not committed
stays behind in the shared copy, which ship sets aside under `~/.10db/kept/`.

Turned down: asking on a multi-task Start (the rule already groups it), asking inside the scheduler tick or a write
(a model call would stall every launch), and asking about several partners in one call.
