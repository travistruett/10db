# An idle lane run that holds no claims leaves no files in the shared folder

- **Date:** 2026-12-02
- **Amends:** `decisions/2026-12-02-a-lane-holds-its-claims-while-its-work-is-in-the-folder.md`

## Decision

A park is owed only by a lane run that holds claims. A lane run that is queued, set aside, paused on a limit or failed, has no
session or lease, is not waiting to be verified (a failed run's gate is over) and holds **no** claim can still have files in Your folder: its claims
were released before parks existed, or by a path that does not park. Nothing owns those files and nothing moved them.

The scheduler's park sweep now also reads each project's folder for them, at most once per park retry wait and only
while the project has such a run (`runner/lane-stranded.ts`, `sweepStrandedLanes`):

- A changed file whose bytes and mode are what such a run's lane commits made it at its lane tip is that run's work.
  It goes back to the base's version, whichever task's claim covers its path now. A park already leaves such a file
  alone as the lane's work, so nothing else would move it.
- Before any file moves, the run's lane tip is recorded as its task's kept work, with the claims that own every path
  the lane changed since it left its base. The run's next start asks for those claims and puts the work back, as it
  does after a park.
- Nothing is committed: the bytes are on the lane already. A file that differs from the lane's tip (edited since),
  a secret file, and a file a run of the same task holds a claim for are left as they are.
- It runs on the project's Cut queue with the folder's git turn, only while the folder is on the lane's base, and
  holds the task's runs from launching while its files move, as a park does. One restore covers every run found, so a
  file two lanes committed alike goes back once. It is safe to run again after a crash at any step.
- A run that is working, waiting on a person, or queued with its gate next is never touched.
- The task gets one notice naming the files and the lane branch.

## Why

In one builder's project nine queued and failed runs with no claims had 35 files in the folder, each equal to its
lane's tip. Two lanes' source was there without the generated client it calls, so every other lane's typecheck
failed on them, and no run could be asked to settle them: a queued run with no claims is not an owner, and the park
sweep lists only runs that hold claims. Resetting the files by hand would have left each run to start again with its
work on its branch and no kept-work record to put it back.

Reading "equal to the lane's tip" from git rather than from claims is what `pathsLanesCommitted` already does for a
park and for the watcher, so the sweep adds no new rule for whose file it is.

Turned down: making such a run owe an ordinary park. A park commits what the folder holds under the run's claims
and releases them; a run with no claims has neither, and its work is already committed. Turned down: sweeping a file
that differs from the lane's tip. Those bytes are on no branch, so only the builder can say whose they are.
