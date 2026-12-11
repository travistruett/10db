# A start behind an unmerged prerequisite holds its batch uncut

- **Date:** 2026-12-11
- **Amends:** `decisions/2026-10-30-done-means-merged.md` (what happens to a dependent started while its
  dependency's pull request is open)

## Decision

- In a pull-request project, a start that makes a new batch whose tasks wait outside it only for finished
  work still on its way to the base (a batch not shipped, or a pull request not read as merged) is taken.
  The batch is `CUTTING`, its runs `QUEUED`, and the app setting `merge_wait.<batch id>` marks it held: no
  branch is cut and no start card is raised. Each run says it waits for the prerequisite to merge.
- Once nothing outside the batch is waited for, the marker goes and the batch is cut as any other, so the
  branch is made from a base fetched after the merge. A held batch whose runs have all ended is deleted.
- A held batch is not being cut: a restart leaves it, it blocks no update and counts in no batch in flight,
  it raises no Stuck card, and it holds no free lane from Auto-start.
- A prerequisite whose pull request closed or whose batch was abandoned is not waited for at a start: the cut
  refuses it with a card. One that ends that way under a held batch leaves the runs queued under the one card
  for the prerequisite, whose answers cancel them or drop the dependency.
- A goal's task that would join a batch but waits only for open pull requests starts a held batch of its own.
  Any other join of an open batch is refused with a card, as before.
- A held batch in Your folder is that folder's one unfinished batch. Another start there is refused with the
  reason, and Auto-start passes shared tasks over, until it is cut and has shipped or its tasks are cancelled.

## Why

A task whose prerequisite had shipped with an open, green pull request was cancelled with "Not started",
whether 10db or the builder started it, and had to be started again by hand after the merge. The merge is
the only thing it waited for, and 10db already watches for it.

The batch is held rather than not made, so the task has a queued run that says what it waits for, and Cancel
and Drop Dependency work as they do for any waiting run. An app setting marks it, as no new batch state or
column is needed to tell a cut that has not begun from one under way.

Turned down: cutting at once and merging the base in after the prerequisite merges, which leaves a branch
without the code its task depends on. Letting other Your-folder starts past a held batch needs a change to
the one-unfinished-batch index, and making a join of an open batch wait needs a base merge into it; both are
left for later.
