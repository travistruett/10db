# Task 6: the loop and Linear Done

Read the index's Brief and Global Constraints first. Size: Core (it decides when an issue is called Done). Depends
on tasks 1 and 2, and on task 4's `runVerified`. If task 4 has not merged yet, move `verified.ts` here and let task
4 call it.

**Files:**

- New `apps/daemon/src/linear/loop.ts`: `loopOf`, `isLoopTask` and `landedVerified`.
- `apps/daemon/src/linear/reporter-status.ts`: `doneStatus`, `loopLandedStep`, and `ownsStarted` in
  `pickStatusMove`. `moveText` says "moves to <Done>" for a loop landing.
- `apps/daemon/src/linear/reporter.ts`: `statusMoveOf` only.
- `apps/daemon/src/linear/reporter-status.test.ts`: extend only.
- `apps/daemon/src/linear/AGENTS.md`: the reporter-status and reporter notes, and a line for `loop.ts`.
- A new decision, `2026-12-01-a-loop-issue-moves-to-done-on-a-verified-merge.md`, in `docs/architecture/decisions/`.

**Implements**, exactly (index, Interfaces): `loopOf`, `isLoopTask`, `landedVerified`, `doneStatus`,
`loopLandedStep`, `pickStatusMove` (`ownsStarted`). **Calls:** `LinearLoop`, `linearLoopKey`, `getAppSetting`,
`linearLinkOf`, `runVerified`, `transitionOf`, `canMove`.

**`loopOf`** parses `getAppSetting(db, linearLoopKey(projectId))` with `LinearLoop.safeParse`. Unset or unreadable
gives null. **`isLoopTask`** is `loopOf(task.projectId) !== null && linearLinkOf(db, taskId) !== null`. A link to
an issue of another Linear project counts as well. M2's sync owns which issues belong to the project; the decision
file says so. **`landedVerified`** takes the task's newest Done workstream and requires `runVerified` true and a
task landing whose kind is not `branch`. A `hold` landing merged by hand is still on the base branch.

**`statusMoveOf`** (reporter.ts, around line 1149). For a loop task (`isLoopTask(post.taskId)`):

- Pass `ownsStarted: true` to `pickStatusMove` for every transition. It lifts only the "builder moved it since our
  last set" return, and only when `current.type` is started (G9). The `happenedAt < lastSet.updateAt` rule and
  `MOVABLE` (G10) are unchanged.
- For `LinearTransition.Landed`, the step is `loopLandedStep({ verified: landedVerified(post.taskId), statuses:
  read.statuses, review: convention?.review })` in place of `convention?.landed` (G7, G8, G11). It is computed
  after `read` is checked, since the Done status needs the team's statuses. `canMove(Landed, undefined)` is already
  true, so nothing is refused for lack of a step.
- The daily check's rows (`reconcile.ts`) carry a `transition`, and their task goes through the same
  `statusMoveOf`. So a task that later turns verified (an out-of-moves Drop, O3) moves to Done there.
- A noteSteers project: the loop's Landed step is 10db's to move whatever the note says, as a convention step is
  today.

**`doneStatus`** picks the lowest-position status of type `completed`. With no positions (Linear's MCP lists none),
it takes the completed status named "done" in any case, else the only completed status. Several unnamed ones are a
guess, so it returns null (G11).

**State-table rows:** G7-G11; L1 and L2 for the Linear column.

**Tests.** Extend `reporter-status.test.ts`; this is a pure rule table, so it is core, and it adds no new file.

- `doneStatus`: positioned; no positions with "Done"; no positions and one completed status; two unnamed, giving
  null.
- `pickStatusMove` with `ownsStarted`: the issue moved by a person from In Progress to In Review still moves. One
  in a completed type does not.
- `loopLandedStep`: verified gives Done; not verified gives the review step; verified with no Done gives a null
  state.
- Commit value card: `protects=an issue reaches Done only on a verified merge; fails_when=an unverified landing
  moves to Done, or a person's move strands it; why_new=pure rule table; no_claim=the reporter session's write`.

**Spec sections:** "3.2 The loop's cards", the paragraphs "Linear Done (NEW, on BUILT moves)" and its "Ownership"
and "Unproven criterion" bullets; the "Run end states in the loop" table's Linear issue column; the brief's
"Builder's ruling (2026-12-01)".
