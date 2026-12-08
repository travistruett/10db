# A prerequisite whose batch waits on its dependent is stuck, and an unmerged one is its own end

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-12-07-a-prerequisite-in-a-pull-request-counts-once-it-merges.md`

## Decision

`doneWorkLeftOf` (`packages/db/src/store/tasks.ts`) decides from the prerequisite's batch alone, never from
its project's current delivery. A batch that is not a separate copy has its work on the base once it shipped
with no pull request (it landed locally, as a Workbench pass's batch does at its close) or its pull request
merged, and once it closed with no commits beyond the base. A run with no batch worked on the base itself.

A dependency whose batch has not shipped (`merge: 'ship'`) is checked for a cycle: when an unfinished member
of that batch waits on the dependent, directly or through other tasks (`task_deps`), the batch can never ship,
since a batch ships only once every member has settled. That wait sets `waitsForThis`, reads "for <task>'s
batch to ship, which waits for this task", and is endless, so the stall sweep raises the Stuck card. A
pull request that is open or not read yet reads "for <task>'s pull request to merge"; a batch that has not
shipped reads "for <task>'s batch to ship".

A prerequisite whose pull request closed without merging, or whose batch was abandoned, ends as
`ended: 'unmerged'`, not `failed`. Its wait line, its ended-prerequisite card and the `wait_on_prerequisite`
reply say that its work won't reach the base, and the card offers Drop and Cancel waiting but no Retry: a
finished task is not run again, and an older card's Retry does nothing for it.

The base comes into a run's copy again at relaunch when its last session was told to wait (`waiting: true`),
or the run parked on a prerequisite after that session started: its move into `PAUSED_LIMIT` gave
`PREREQUISITE_PARK_REASON` (`parkedOnPrerequisiteSince`). That a session merely called `wait_on_prerequisite`
is not enough.

## Why

A review of the first change found a silent deadlock: a batch X holds A and B, P waits on A from its own
batch, and B parks on P. P waits for X to ship, X waits for B, B waits for P, and no wait was endless, so no
card ever said so. Starting such a dependent into the prerequisite's open batch was turned down for now: the
dependent's run already has its own copy, and moving a run between copies is a change of its own; the
Stuck card puts the choice in front of the builder instead of leaving it unseen.

Calling a closed pull request "failed" told the builder the task failed and offered a Retry that starts a
done task again, which does nothing. Reading the project's delivery let a batch made under one delivery be
judged by another after the builder switched, and left a pass's batch that landed locally (`SHIPPED`, no pull
request) waiting forever. Keying the base refresh on the tool call alone took the base when the call answered
"already landed, carry on" and missed a run parked on a dependency the builder added mid-run.
