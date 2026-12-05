# A Blocked task says why, and a batch failed off its branch resumes when the branch is back

- **Date:** 2026-12-04
- **Amends:** decisions/2026-10-29-hold-a-queued-task.md

## Decision

`TaskDto.blocked` is `{ why, next, until? }`, set only when the task's board status is Blocked
(`packages/db/src/store/blocked-reason.ts`). `why` is one sentence, `next` is what moves the task, or that it
moves by itself, and `until` is when, for a usage limit with a known reset. `next` names only an action the
daemon accepts for that task. The Board's card and the task drawer show it, so a held card no longer says
`Held: not in the queue`.

A held run's reason is read from the `workstream.changed` event that moved it to `HELD`: the builder, an
agent, or recovery after two unclean restarts. A run with no such event says none was recorded.

A batch that is `FAILED` with `wrong_branch`, is not a pass's, and whose project is not archived, has its
checkout read on every scheduler tick. Archiving leaves a failed batch alone, so an archived project's batch
stays failed; once the project is restored and its checkout is on the branch, it is retried like any other. When the batch's branch is checked out again, its wrong-branch cards close and it is retried as Retry
does, once per return: another retry needs the checkout to leave the branch and come back, or the daemon to
restart. The cards close but nothing is retried where Retry would ship past a failed run, or would ship work
that was only ever cancelled. Nothing switches a branch.

Work that shipped some other way is not detected. A task whose pull request was closed offers Close Task, which
is the way out for it.

## Why

A task sat in Blocked with a held run and a batch that had failed off its branch, with nothing on the run or
the card to say so, after the folder was already back on the branch. Two more sat there after their pull
request was closed on purpose.

The reason is on the DTO, not only in the desktop's text, so the API and agents read the same sentence. A
hold's reason is already in the event log, so runs held before this change get one with no migration.

Retrying on return is what the batch was doing when it failed, so it needs no new press. It is narrower than
Retry because a button press accepts shipping past a failed run, and a branch checkout does not.

Alternatives turned down:

- **Guess that the work shipped elsewhere.** No link from a refiled task to the one it replaces was found, and
  a wrong guess would close work that never landed.
- **Switch the folder back for the builder.** The checkout is theirs, and may hold work.
- **Clear other ship failures the same way.** Only a branch checkout is cheap to read each tick and says
  plainly that the cause is gone.
