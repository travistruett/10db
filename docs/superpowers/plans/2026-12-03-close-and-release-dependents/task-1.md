# Task 1: Close and release dependents

## What it must do

- `closeTask(ctx, id, opts?: { releaseDependents?: boolean })`. With the flag, after every existing check that is
  not about dependents has passed, it deletes the task's dependency edges both ways (as `retireTaskUnconditionally`
  does) and retires it, in the caller's one write. It emits `TaskChanged` for each task that depended on it, so
  the Board and the scheduler see the release. Without the flag it behaves exactly as today.
- `POST /tasks/:taskId/close` accepts an optional zod-validated body `{ releaseDependents?: boolean }`; no body is
  today's call. The agent-skill access table already allows this route; keep it so.
- The `10db-task` CLI's close command takes `--release-dependents` and its help says what it does in one line.
- The Board: where Close shows the dependents refusal today, offer a second action, **Close and Release N Tasks**
  (N from the error's list), which calls close with the flag. Plain Mantine, the existing confirm pattern.
- The answer names what was released: return the released tasks' ids and titles beside the task (extend the
  route's response; the CLI prints them).

## Tests (only these)

- One store test on a real SQLite file, beside the existing close tests: a failed task A with open dependents B (A
  only) and C (A and an unfinished D), and A itself depending on E. Close with the flag: A is cancelled, no edge
  names A, B has no unfinished dependency, C still waits on D, and a `TaskChanged` is emitted for B and C. Close
  without the flag still throws `TaskHasDependentsError`. Red first.
  `Value: protects=releasing a failed task's dependents removes exactly its edges; fails_when=a dependent keeps waiting on a cancelled task, or another edge is removed; why_new=core (data: dependency edges); no_claim=what a released task does when it runs`.
- The loop e2e is not extended: the Board action is one button on an existing dialog. Click it once in the dev
  window, or say it was not clicked.

## Notes

`packages/db/AGENTS.md`, within budget. A decision file in the decisions folder, named
`2026-12-03-closing-a-failed-task-can-release-its-dependents`.

## From plan review (binding)

- **The store returns what it released:** `closeTask` answers `{ task: TaskDto; released: { id: TaskId; title: string }[] }`
  when called with the flag (keep the plain `TaskDto` answer for the call without it, or change every caller: your
  choice, say which). The daemon's `closeTask` (`apps/daemon/src/daemon/services.ts`, about line 1598) then, in the
  same write, withdraws each released task's wait card with `withdrawPrerequisiteCards` (the status card keyed
  `waits-on:<dependent>:<prerequisite>`, `apps/daemon/src/inbox/prerequisite-card.ts`; it closes today only while
  the dependent still names the prerequisite, `runner.ts` about 1657), and the closed task's own `waits-on` cards.
- **A released task that holds a QUEUED run starts by itself** on the scheduler's next tick; only one with no run is
  Ready on the Board. The button's confirm text says so: "They start by themselves if they were waiting to run."
- **Remove takes the same flag.** A prerequisite that was retried and then cancelled is closed through
  `removeTaskFromBoard` (`tasks.ts`, about 1606), which refuses the same way. Give that path the same option and
  the same answer; the route and CLI for Remove take `releaseDependents` too. A never-started task with dependents
  is released the same way.
- **An already-cancelled task** returns early today and releases nothing: with the flag, a cancelled task that still
  has edges has them deleted and its dependents answered, so a half-done state can be repaired.
- **The count on the button** cannot come from `TaskHasDependentsError` (a message only). Count the open tasks whose
  `dependsOn` includes the task from what the Board has loaded. Close is offered from `board-view.tsx` (about 516),
  `task-drawer.tsx` (about 961 and 1086), the bulk `needs-you-panel.tsx` (about 426) and `useCloseTask`
  (`apps/desktop/src/daemon/queries.ts`, about 692). The bulk panel does not offer release; it keeps refusing.
- **The route's body** is parsed as Start's is (`app.ts`, about 3176: empty text becomes `{}`).
- **The decision file** says an agent holding the skill token can release its own failed prerequisite's dependents,
  and why that is acceptable (it is the builder's delegate; the flag is explicit; nothing is destroyed).
