# Plan: Separate Copies as a Commit Directly project's default, and Move Open Tasks

Size: **Core** (task placement, project settings, the copy start path), about 500 lines. Milestone 3 of
`docs/superpowers/specs/2026-12-02-10db-workspace-modes-design.md` (§1.2, and the row and Move Open Tasks of §3).
Four tasks, two tracks, one pull request. No migration.

## Brief

- **What changes for you:** Settings › General › Running Tasks has one row, Where Tasks Work (Your Folder or
  Separate Copies), for both deliveries. Under Commit Directly, Separate Copies needs a gate command and the row
  says so. Move Open Tasks, beside it, shows how many tasks it would move and moves them. A copy task that cannot
  be a copy runs in Your Folder and says why; no copy start is refused with a card. The teardown command is
  optional.
- **What it buys:** Ampsio's open tasks moved to copies in one click, and new tasks landing there by default.
- **What could go wrong, and how we'd know:** a task moved that should have stayed (one with kept work or a lane
  branch stays, and the answer lists what stayed and why); a copy with no teardown command leaves containers
  behind (the project's own).
- **Calls you might disagree with:** the Default for New Tasks row and the Separate Copies switch both go; the one
  row replaces them. A new project's default does not change here (that is the setup milestone).
- **Needed from you:** nothing.

## Global constraints

- Root `AGENTS.md`, `.claude/rules/code-style.md`, `.claude/rules/testing.md`, and the `AGENTS.md` of every directory
  touched. Name test files when running them (`pnpm exec vitest run <file> --maxWorkers=2`); typecheck and lint what
  changed; never the suite. Commit after each green step, naming every path. Scratch goes in your own folder.
- No migration: `copy_teardown_command` in the journal stays NOT NULL and a copy with none pins `''`, which
  `runPinnedTeardown` already skips.
- Existing projects keep their mode. Nothing here moves a task without the builder's click or a start.
- Do not touch landing (`copy-landing.ts`, `ship.ts`), the copy cap or the memory hold.
- Provider parity: nothing here reads the account or provider.

## Interfaces

```ts
// packages/db/src/store/tasks.ts
export interface OpenTaskMove {
  moved: TaskId[];
  stayed: { taskId: TaskId; reason: string }[];
}
/** Moves every open task that may move to the project's saved mode. `skip` is the daemon's pending-join check. */
export function moveOpenTasks(
  ctx: WriteContext,
  projectId: ProjectId,
  skip: (taskId: TaskId) => string | null,
): OpenTaskMove;
/** The same answer without writing, for the count the button shows. */
export function openTasksToMove(
  db: DbReader,
  projectId: ProjectId,
  skip: (taskId: TaskId) => string | null,
): OpenTaskMove;

// apps/daemon/src/delivery/start.ts
/** Why this task cannot be a separate copy, or null. */
// a `BatchStarter` method, since the review-step check reads the plan
copyUnfit(project: ProjectDto, task: TaskDto): string | null;

// apps/daemon/src/api: POST /projects/:id/placement { dryRun?: boolean } -> OpenTaskMove
// packages/contracts: the request and response schemas; `edit_task` (builder MCP) gains `workspaceMode`
```

## State table (design, not a test list)

| Task or copy | Event | Outcome |
| --- | --- | --- |
| Open task, latest run not active, placed by rule | Move Open Tasks | moved |
| Open task the builder placed by hand | Move Open Tasks | stays: "placed by hand" |
| Open task with kept work or a lane branch from a folder run | Move Open Tasks | stays: its work is in the folder |
| Open task whose latest run is active | Move Open Tasks | stays: "running" |
| Open task whose latest run is in an unfinished batch | Move Open Tasks | stays: its work is in a copy |
| A page of a live pass, or a task with a pending join | Move Open Tasks | stays, with the reason |
| Task already where the project's tasks work | Move Open Tasks | in neither list |
| Queued copy of several tasks, some unfit | its cut | the fit members are cut as one copy; each unfit one is placed in Your Folder with its own reason and a queued run the scheduler holds until its dependencies are done; a fit member that depends on an unfit one goes back to the Board with the start card naming that dependency |
| A pass page, or a fix-join into an existing copy, that is unfit | start | refused, as today |
| Copy task, process has no review step / deps hazard / lands off base / no gate / copies off | start, or a queued copy's cut | placed in Your Folder with the reason, started there; no card |
| Local project with worktree default | a write leaves it unable to make copies (no gate, copies off) | default returns to Your Folder in the same write |
| Any project | delivery changed, and the patch names a default valid for the new delivery | that default is kept |

## Tracks

- Track A (daemon, one implementer): task 1, task 2, task 3, in order.
- Track B (desktop, one implementer): task 4, after track A's task 3 is committed (it calls the route). It extends
  `apps/desktop/e2e/loop.spec.ts`'s copy section to set the row and use Move Open Tasks, run locally once.

## Tasks

1. A local project may default to copies; the teardown command is optional. (`task-1.md`)
2. A copy task that cannot be a copy runs in the folder. (`task-2.md`)
3. Move Open Tasks: the store, the route, the MCP field. (`task-3.md`)
4. The Where Tasks Work row and Move Open Tasks in Settings. (`task-4.md`)
