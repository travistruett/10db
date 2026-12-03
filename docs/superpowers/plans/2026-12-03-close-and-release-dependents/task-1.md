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
