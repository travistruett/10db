# A prerequisite in a pull request counts once it merges

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-11-02-a-lane-starts-on-the-base-as-it-is-now.md`

## Decision

Under pull-request delivery, a finished task that another task waits on (`dependsOn`, or
`wait_on_prerequisite` mid-run) counts as done for that dependent only once the batch it finished in has its
pull request merged (`prState` `merged`). Until then the dependent's run stays queued, and its wait line in
the Factory and the run's drawer reads "for <prerequisite>'s pull request to merge". `dependencyWaits` and
`listTasks`' `depsDone` (`packages/db/src/store/tasks.ts`) share one rule, `doneWorkLeftOf`:

- the dependent's own batch holds the work (same branch): done, as before;
- a run with no batch worked on the base itself: done;
- a separate local copy: done once it ships (lands), as before;
- any other batch, judged by the batch alone and not by its project's delivery: done when it closed with no
  commits beyond the base, or shipped with no pull request or with its pull request merged; waiting while it is
  cutting, open, shipping, failed, or shipped with its pull request open, unknown or not read yet; ended
  (`ended: 'unmerged'`) when the pull request closed without merging or the batch was abandoned. The waiter of
  an ended one is listed on that prerequisite's ended-prerequisite card, which offers Drop and Cancel waiting
  but no Retry, so it is not left queued without a card. The pull-request watch reads a closed pull request no
  more (`listWatchedPullRequests`), so one reopened later stays ended to 10db.

A run whose last session was told to wait by `wait_on_prerequisite` (`waiting: true`), or that parked on a
prerequisite after that session started, takes the base again at its next launch (`baseFirst` in the runner
calls `BaseUpdates.atLaunch` even though the run already ran a session), so the merged prerequisite is in its
copy before the session starts: a fast-forward or 10db's base merge, as a first launch has
(`decisions/2026-12-07-a-run-that-waited-restarts-on-the-base.md`). A run that never launched takes the base
at its first launch already.

The rule is the same on every provider: it reads only the batch and its pull request.

## Why

An unattended run waited on its filed prerequisite, which reached DONE at 09:39:51; the waiter got a lane the
same second, while the prerequisite's pull request opened only at 09:40:54 and merged at 09:46:48. The wait
had looked only for a local copy that had not landed (`isLocalCopy`), so for a pull-request batch a finished
task counted as landed. The lane started on a copy without the code, asked the builder about it, and the run
sat held for 5.3 hours. A second gap made it worse: a lane that had already run a session kept its copy as
it was, so even after the merge it would not have seen the code.

Waiting for `SHIPPED` instead was turned down: a shipped pull request can sit open, fail its checks or close.
Merging the base into every relaunch of a task with any prerequisite was turned down: most planned tasks have
one, and moving their base between every handoff changes what a lane works on mid-task; the run that parked on
a prerequisite is the one whose copy is known to predate the work it waited for.
