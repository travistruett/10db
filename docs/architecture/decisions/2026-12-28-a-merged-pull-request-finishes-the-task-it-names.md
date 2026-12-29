# A merged pull request finishes the task it names

- **Date:** 2026-12-28

## Decision

A task can be done by a pull request 10db did not open. Three things say so (`apps/daemon/src/merged-work/`):

- **A line in the pull request.** `10db task: <id>`, or `Closes`, `Fixes` or `Resolves <id>`, alone on its line in
  the body. After each round of the pull request watch, a pull request with that line that merged into the project's
  base branch after the task was filed marks the task Done, names itself on it and stops its run with the reason. It
  does so once: a task the builder reopens stays open. A page of a Workbench pass is left to the builder.
- **A mark by hand.** Mark Done on the Board, or the 10db-task skill's `done`, names the pull request. GitHub must say
  it is one of the project's repository and has merged into the base branch or the task's own landing branch.
- **The same work, unnamed.** Before Auto-start takes a task, and before 10db starts a follow-up or prerequisite of its
  own, the judge is asked (`already_merged`) whether one of the likeliest pull requests merged since the task was filed
  already did it. A yes at the floor only holds the task: the card says "May already be done" and names the pull
  request, and the builder marks it done or presses Start.

A check that can't be made, with the judge off or GitHub unreadable, lets the task start. The builder's Start is never
checked. The judge runs on whatever account decisions run on, a plan login included, so this is the same for every
provider.

## Why

Four Board tasks were built in a session outside 10db and merged. Nothing told 10db, so they stayed Ready and it built
one of them again.

Marking a task Done stops its run and frees the tasks that wait on it, so it takes a line that declares the task or a
person's word. A judge's guess only holds a start, which one press undoes.

Turned down:

- Any mention of a task's id finishing it: a pull request also names the tasks it follows up or leaves for later.
- Matching titles alone: two tasks about one screen read alike, and a pull request's title seldom repeats its task's.
- Holding every start when the check fails: an outage at GitHub or the judge would stop all unattended work, which
  costs more than a task built twice now and then.
