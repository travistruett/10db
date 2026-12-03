# One task at a time works in the shared folder

- **Date:** 2026-12-02
- **Amends:** `decisions/2026-12-02-a-lane-holds-its-claims-while-its-work-is-in-the-folder.md`

## Decision

Every run whose checkout is the project's own folder (no batch worktree, not a pass page, not a pass's setup
task) asks for one more claim, `ClaimKind.Folder` named `folder` (`FOLDER_CLAIM`), first among its requests at
its launch. It is scoped to the project, owns no path, and is never asked for by `request_claim`. A second
folder task of another task waits on it, and its wait line reads "waits for <task> in Your Folder". Copies
never ask for it. A finished run of the same task hands it over like its areas. A waiting occupant gives the
folder up as the amended decision describes for its claims.

## Why

A folder gate reads every file in the folder, so a second task's files fail the first task's gate. Making the
turn a claim reuses the scheduler's claim wait, the launch write, recovery, the park sweep and the takeover,
with no second mechanism. A restart sends every unfinished run back through the launch write, which grants the
claim in queue order. Rejected: a scheduler rule beside claims, which each of those paths would have to learn.
