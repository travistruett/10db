# Plan: close a failed task and release the tasks that wait on it

Size: **Core** (data: dependency edges), small: about 80 lines of code. One task, one implementer, one pull request.
No migration.

## Brief

- **What changes for you:** closing a failed task that other open tasks wait on is no longer a dead end. The Board's
  Close names the waiting tasks and offers **Close and Release 3 Tasks**; the `10db-task` CLI's close takes
  `--release-dependents`. The closed task's dependency links are removed, so each task that waited on it goes back
  to planned work (Ready, or still waiting if it has another unfinished dependency).
- **What it buys:** a chain behind a failed prerequisite can be released without editing the database. Ampsio has
  six such chains, two to five deep.
- **What could go wrong, and how we'd know:** a released task starts without work it needed and fails; its run says
  so. Nothing is released without the explicit flag or click.
- **Calls you might disagree with:** it works for any failed task with dependents, not only ones an agent filed as a
  prerequisite: the builder is choosing, and the store has no record of who made a dependency. Remove (a task that
  never started) is unchanged and still refuses.
- **Needed from you:** nothing.

## Global constraints

- Root `AGENTS.md`, `.claude/rules/code-style.md`, `.claude/rules/testing.md`, and the `AGENTS.md` of each directory
  touched. Name test files when running them; typecheck and lint what changed; never the suite. Commit after each
  green step, naming every path.
- Without the flag, every refusal stays exactly as it is (`TaskHasDependentsError` naming the dependents).
- Provider parity: nothing here reads the account or provider.

## State table (design, not a test list)

| Task | Event | Outcome |
| --- | --- | --- |
| Failed, open dependents | Close | refused, naming them (unchanged) |
| Failed, open dependents | Close with release | its edges to dependents deleted; task cancelled; each dependent emits `TaskChanged`; one with no other unfinished dependency is Ready |
| Failed, open dependents, it also depends on others | Close with release | its own dependencies are deleted too (a cancelled task waits on nothing) |
| Finished with a pull request closed unmerged, open dependents | Close with release | same as failed |
| Not failed (running, never started, shipped and open or merged) | Close with release | refused as Close refuses today; the flag changes nothing |
| Dependent that is running or done | Close with release | its edge is deleted like the others; nothing else about it changes |

## Task 1 (`2026-12-03-close-and-release-dependents/task-1.md`)

Files: `packages/db/src/store/tasks.ts` (`closeTask`, `refuseWhileOpenDependents`, `retireTaskUnconditionally`),
`packages/contracts/src` (the close request's schema; regenerate `generated/`), `apps/daemon/src/api/app.ts` (the
`POST /tasks/:taskId/close` route, about line 3161) and `api/services.ts`, `packages/agent-skill/src/commands.ts`
(the close command and its help; `SKILL.md` if it lists the flags), and the Board's Close in `apps/desktop/src`
(where `TaskHasDependentsError`'s message is shown today).
