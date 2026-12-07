# A gate failure is charged to whoever caused it

- **Date:** 2026-12-02
- **Amends:** `decisions/2026-12-01-a-shared-folder-gate-waits-on-another-tasks-uncommitted-files.md` (its
  uncommitted-only hold and its rule that a failure with no owner is the run's own),
  `decisions/2026-11-27-a-failing-ship-gate-is-fixed-by-10db-until-it-is-out-of-moves.md` (a separate copy's batch
  now gets the fix task, a pass close's failure starts its pages' fix, and "outside twice" is only the base's)

## Decision

A failed lane or ship gate is charged by one ordered, pure table, `gateBlame` (`delivery/gate-blame.ts`), over
facts read apart from it (`runner/gate-facts.ts`).

A crash or a timeout is read first (rows 6 and 7): the output shows an infrastructure line
(`delivery/gate-infra-lines.ts`), or the check ran past its limit. A dropped database connection fails every test
that was running, so the files such output names say nothing of who broke them. The first one reruns the gate with
no attempt used, and its gate evidence is recorded before the rerun. A second one is held and rerun every 15
minutes only when another run of the project hit the same line (a timeout: the same command) within the hour;
otherwise it is the run's own, so a single run that times out twice is charged. Then the first row that matches
wins:

1. The output names a file the run changed: the run's own, an attempt used.
2. Every named file has a run that can still settle it (`foreignOwner`, `CAN_SETTLE` unchanged, so a queued, held or
   verifying run is never an owner), committed or not: held, no attempt. The owner's task gets the failing lines as
   a notice keyed `gate-foreign:<holder>`. An uncommitted path's hold ends when it is committed or reverted, a
   committed path's when its owner commits it again; either ends when no owner is left.
3. Every named file's last writer is another run whose latest gate after that commit passed, and no other run has
   committed since: this run broke them, charged at once.
4. Every named file has no owner and no passing gate, in the project's own folder: one fix task for the project per
   failure signature (app setting `gate_unowned.<projectId>.<hash>`), a repeat attaches to it, and the run is held
   with no attempt until it lands. A cancelled or failed fix task files no second one, and the hold then ends only
   when a named file changes. When that fix task would claim an area the held run holds, it could never start
   while the run waits for it, so the failure is the run's own.
5. Every named file is one the base changed, in a separate copy: the base's.

Row 8: anything else, a mix of classes, or facts that can't be read, is the run's own.

At ship, `gateFailureAction` takes the blame instead of `outside`: own takes the fix task as before, foreign holds
the ship, unowned files the row-4 task and holds, infra reruns, and the base reruns once and only then reaches
Out of Moves for "outside twice". A crash in a worktree or copy is read by the same table, never as the base's.
A separate copy's batch takes the fix task like any other (its gate runs before its landing writes the folder),
provided its process has a review step.

A Workbench pass's batch never reaches the ship gate: only its close ships it, gating the pass's tip itself
(`gatePassTip`). When that gate fails on files of the pass's signed-off pages, each page it names takes the
failing lines as its next message in a new run, as the builder's message would reopen it (`pass/close.ts`), and
the close's notice names them. The pages are the pass's tasks, so they are its fix task; Close Pass runs the gate
again, since a close ships only what the builder confirmed. A failure that names no page is the notice alone.

A commit made outside the commit tool has no known writer, so row 3 can't apply to it. Until stage 3's cause cards
exist, each hold posts the `gate-held:<id>` notice and a Gate wait. The gate, git and notices are 10db's own
work, so every provider behaves the same.

## Why

On Ampsio a run burned its attempts on lint errors in files another lane had committed, and on a dropped database
connection and a crashed type checker it could not fix
(`~/Agents/notes/10db/specs/2026-12-02-a-card-names-its-cause-design.md` §1, §4). The uncommitted-only hold missed
committed files; charging every failure with no owner to the run punished it for the folder's state.

Turned down: charging a first timeout at once (the spec's row 7 charges a run that times out twice); reading a
crash only when its output names no file (a dropped connection names every running test's file, so it was
charged); a new task inside a pass for its close's failure (a pass's work is its pages, and a task outside them
has no page to work in); closing the pass again by itself once the fix runs end (a close ships the lists the
builder confirmed); a new table for gate history (the gate evidence rows already carry commits, exit codes and tails);
holding on a red base at a lane gate (the only built red-base path is the pull request watch, so it stays the
run's own here); releasing a held run's claims so its fix task could start (the run may be charged on the rerun
and needs them back).
