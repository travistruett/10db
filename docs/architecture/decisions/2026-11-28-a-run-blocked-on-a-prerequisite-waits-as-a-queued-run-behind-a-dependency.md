# A run blocked on a prerequisite waits as a queued run behind a dependency

- **Date:** 2026-11-28
- **Amended by:** `decisions/2026-12-02-a-lane-holds-its-claims-while-its-work-is-in-the-folder.md`, for a lane run's claims

## Decision

- A lane declares that its task can't go on until another task lands with `wait_on_prerequisite { taskId, why,
  opId }`, on every provider (the tool is one of the lane's MCP tools, which Claude and Codex sessions both get).
  The task is the one it filed with `propose` (`prerequisite: true`, whose answer carries the `taskId`) or an
  existing task of the same project.
- The call is one write: `addPrerequisite` adds the dependency (refused for itself, another project, a removed
  task or a loop), takes the prerequisite out of the column it was parked in (the Icebox) when it has no run, and
  raises one Inbox card per task and prerequisite (`inbox/prerequisite-card.ts`, fold key
  `waits-on:<task>:<prerequisite>`), saying what it waits for. It is a status card with no run behind it, so
  nothing parks or waits on it; it is withdrawn when the run starts again or is cancelled.
  After the write 10db starts the prerequisite as the Board's Start does; a refusal leaves it planned on the Board.
- When the session ends by a handoff or by ending its turn, the runner sends the run back to the queue
  (`parkedOnPrerequisite`) instead of verifying or starting another session. Every dependency a run launched
  with was done, so one that is not done after a session is the declared prerequisite. The scheduler already holds
  a queued run behind an unfinished dependency and shows "for X to finish"; when the prerequisite is done, the
  run launches by itself and continues from its last handoff.
- The waiting run releases its area and hazard claims, a run on a lane branch too: the prerequisite usually works
  in the same area and could never start against them, and the launch takes the claims again. A lane run's work
  stays on its lane, which lands on the base as it stands then.
- No acceptance check runs for a run that has not finished: the "Accept without proof, or drop" card only follows a
  run's last gate, which a waiting run never reaches.

## Why

- The loop was a run that checked HEAD, handed off "once the prerequisite lands" and ended, session after
  session. The scheduler's dependency wait is the existing way to say "not until that task is done"; a run that
  declares its prerequisite reuses it, with a recovery, a restart and an endless wait (a failed or cancelled
  prerequisite) handled as they are for any queued task.
- The hand-off's `nextAction` naming a prerequisite was rejected as the signal: prose can't tell a wait from a
  next step, and a model that wrote it once wrote it again each session. An explicit call can be refused with a
  reason and replayed by `opId`.
- A status card rather than a card to answer: the builder is told what the run waits for, but nothing waits on
  them. The card has no workstream target, so settling, parking and recovery never treat it as a wait on the
  builder.
- Not done: a Workbench page can't call it (it runs in a pass with no queue of its own), and a prerequisite that
  is itself blocked starts and waits in the same way.
