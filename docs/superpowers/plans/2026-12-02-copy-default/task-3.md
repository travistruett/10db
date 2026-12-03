# Task 3: Move Open Tasks

Spec: "1.2 Copy as the default, and moving tasks" (fourth bullet); the index's Interfaces and state table.

## Files

- `packages/db/src/store/tasks.ts`: `moveOpenTasks`, `openTasksToMove`, beside `placementRefusal` (about 2092) and
  `copyRefusal` (about 461).
- `packages/contracts/src`: request and response schemas; regenerate `packages/contracts/generated/`.
- `apps/daemon/src/api` and `apps/daemon/src/daemon/services.ts`: `POST /projects/:id/placement { dryRun? }`,
  zod-validated; the service passes `skip` from `starter.joiningProblem`, as a single rule move is preceded by
  `refuseIfJoining` (`services.ts`, about 1605).
- The builder MCP's `edit_task` (`apps/daemon/src/builder/tools.ts`, about line 202; its input in contracts'
  `BuilderToolInputs`): `workspaceMode`, through `patchTask`, so it is recorded as
  placed by hand like a drawer edit.

## What it must do

- Moves to the project's saved Where Tasks Work, never to another mode, so a later sizing or areas edit (which
  re-proposes a rule placement) agrees with it. Each move is recorded as a rule placement with a null reason.
- Moves each open task (not done, not cancelled) not already there, whose latest run is not active, and that
  `placementRefusal`, `copyRefusal` and `skip` all allow.
- Stays, with a reason:
  - placed by hand;
  - has kept work (`getTaskKeptWork`), or its latest run's `laneBranch` is non-null: its work is in the folder;
  - its latest run is in an unfinished batch: its work is in a copy;
  - its latest run is active;
  - it is a page of a live pass;
  - refused by `placementRefusal`, `copyRefusal` or `skip` (their message).
- A task already there is in neither list.
- One write for the whole move; one `TaskChanged` event per moved task. `dryRun` answers the lists and writes
  nothing.

## Tests (only these)

- One store test on a real SQLite file: a project defaulting to copies with one movable task, one hand-placed, one
  with kept work, one running, one skipped by `skip`; `moveOpenTasks` moves the first only and names the others'
  reasons; `openTasksToMove` writes nothing. Red first.
  `Value: protects=a bulk move never moves a task whose work is in the folder or a copy, or that is running; fails_when=such a task is moved; why_new=core (data: where a task's work is written); no_claim=what the moved task does at start`.
