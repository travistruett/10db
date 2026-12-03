# Task 3: Move Open Tasks

Spec: "1.2 Copy as the default, and moving tasks" (fourth bullet); the index's Interfaces and state table.

## Files

- `packages/db/src/store/tasks.ts`: `moveOpenTasks`, `openTasksToMove`, beside `placementRefusal` (near line 2092).
- `packages/contracts/src`: request and response schemas; regenerate `packages/contracts/generated/`.
- `apps/daemon/src/api`: `POST /projects/:id/placement`, zod-validated, beside the project routes.
- The builder MCP's `edit_task` (`apps/daemon/src/mcp`): `workspaceMode`, through the same store write a hand
  placement uses.

## What it must do

- Moves each open task (not done, not cancelled) whose latest run is not active and that `placementRefusal` allows.
- Stays, with a reason: placed by hand; has kept work or a lane branch from a folder run; latest run active; refused
  by `placementRefusal` (its message).
- One write context for the whole move; one `TaskChanged` event per moved task, as a single placement emits.
- `dryRun` answers the same lists and writes nothing.
- A move records the placement as made by rule (so a later Move can move it back), with the reason "moved with the
  project's open tasks".

## Tests (only these)

- One store test on a real SQLite file: a project with one movable task, one hand-placed, one with kept work, one
  running; `moveOpenTasks` moves the first only and names the others' reasons; `dryRun` writes nothing. Red first.
  `Value: protects=a bulk move never moves a task whose work is in the folder or that is running; fails_when=such a task is moved; why_new=core (data: where a task's work is written); no_claim=what the moved task does at start`.
