# 10db finishes a run its checks, its files or its hand-offs stopped

- **Date:** 2026-12-22
- **Amends:** `decisions/2026-12-21-10db-finishes-a-stopped-run-itself.md`

## Decision

Three more ways a run ends are 10db's to finish, as a run its review stopped is: `gate_failed` (its checks kept
failing), `retry_limit` (it kept ending with files uncommitted or in conflict) and `handoff_loop`. The two tries are one
budget for a run, whatever mix of kinds stopped it. `isOursToFinish` is the rule.

- **Still the builder's:** a check the judge chose to ask them about; one that only ran out of time; one that read a
  lane's commits as uncommitted; and work they sent back past the limit. Another try changes none of these. A check
  that keeps failing where no step can build is theirs too.
- **What the try starts on.** A failed check goes to the step that builds, with the check's output. Uncommitted or
  conflicted files go to the same step, named, and are settled before anything is planned again. A hand-off loop starts
  from the last hand-off. The step runs one model up in every case.
- **What the diagnosis reads:** the end of the failed check's output, the last hand-off, or the files, as data.
- **A parked run raises a card, not a quiet line, when something waits on it that only the builder can move:** files it
  left uncommitted or in conflict in the builder's own folder, and a fix for files no run owns, which gates are held on.
  Files left in a copy are in nobody's way. A run made to resolve a pull request's conflict parks quietly and leaves the
  asking to that pull request's own card.
- **Fix runs count.** A CI fix, a conflict resolver, a ship gate's fix and a base's fix are finished the same way. What
  waits on one reads it as working while 10db decides, and as stopped once it is parked.
- **Left alone:** a refused landing, a base that can't be merged, a blocked run, a session that crashed or gave no
  result, a broken install, an onboarding repair and a Workbench page.

## Why

- From 6 to 21 December about 80 runs stopped this way or at their review: 4 on hand-offs, 3 on files, 2 on checks and
  the rest at the review. They are few, but each stood as a card that asked for the same thing, another try.
- Turned down: a budget for each kind, which would let one task go round them all; trying a timed-out check again, since
  nothing says the work caused it; and a time limit of 10db's own for a stalled run, which it already restarts.
