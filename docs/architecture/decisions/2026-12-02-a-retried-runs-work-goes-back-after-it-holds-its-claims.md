# A retried run's saved work goes back once the run holds its lane and claims

- **Date:** 2026-12-02
- **Amends:** `decisions/2026-11-09-a-board-start-puts-kept-work-back.md` (when the put-back happens)

## Decision

A run's saved work (a failed run's take-out, or a task taken out of a pass) goes back into the checkout it
runs in as the run starts: `putBackAtStart` is the first step of the runner's `run()` after the base and
migrations steps, so it happens after the scheduler has granted the lane and the claims and before any
session. The scheduler's kept-work gate no longer writes anything: it says no only while a take-out of the
run's failed work is still moving files out of Your folder, so a Retry never starts on files in motion.
Retry and Spend More Attempts record state only.

In Your folder the put-back holds the folder for git work (`reserveGitWhenFree`), so a chat's turn goes
first. A stop, cancel or shutdown during that wait ends it and leaves the work saved; the next start puts it
back. A put-back that fails is logged and the run goes on, with the work still saved, as before. A run in a
pass, a run of a batch that is not open, and a task with nothing saved get nothing written.

Spec §5.4 call 33 now reads "before its session begins", not "before its lane can launch".

## Why

The put-back used to run from the gate, as soon as the run would launch and its claims were free, before the
claim write. The run held no claim and no lane while the job wrote its files, so a later tick could give the
claim to another lane or find the lane cap full, and the run waited queued with its files in Your folder. In
Ampsio on 2026-12-02 a retried run's files sat in the shared folder for 8 hours, imported a client another
lane had since regenerated, broke the shared app and failed other lanes' gates.

Turned down:

- **Taking the work out again when a run misses its launch.** A second take-out of files a first just wrote
  risks losing data and adds a state to recover.
- **A gate that takes the claims itself before it puts the work back.** It would duplicate the scheduler's
  claim and lease logic in a second place.

A run in Starting now waits on a chat's hold of Your folder, which a queued run did not. The wait is bounded
by the chat's turn and ends on a stop.
