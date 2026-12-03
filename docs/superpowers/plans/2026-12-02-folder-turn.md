# Plan: one task at a time in Your Folder (the folder turn)

Size: **Core** (scheduler, claims, recovery), small: about 200 lines of code. Milestone 1 of
`docs/superpowers/specs/2026-12-02-10db-workspace-modes-design.md` (§2.1). Two tasks, one track, one pull request.

## Brief

- **What changes for you:** a project's folder runs one task at a time. A second folder task waits with the line
  "waits for <task> in Your Folder". A folder task that is waiting on you, on a limit or on a prerequisite is moved
  aside (work to its lane branch) when another folder task needs the folder, and comes back at its next start.
  Copies are not affected.
- **What it buys:** a folder gate reads one task's work, so it tests what lands. Most Tasks at Once can go back
  above 1 without folder collisions.
- **What could go wrong, and how we'd know:** the folder held by a task that is not working and cannot be parked (a
  project with no gate has no lane branches); the wait line names it. Folder throughput drops to one; the queue
  shows it.
- **Calls you might disagree with:** the turn is a claim, not a new scheduler rule, so every existing claim path
  (wait line, park, recovery, kept work) carries it. Cost if wrong: a claim kind that owns no path is one more case
  wherever claims are listed.
- **Needed from you:** nothing.

## Global constraints

- Root `AGENTS.md`, `.claude/rules/code-style.md`, `.claude/rules/testing.md`. No migration: `claims.kind` is text.
- Run `pnpm exec vitest related <files> --maxWorkers=2` for the files you change, typecheck and lint; never the suite.
- Commit after each green step, naming every path. Scratch files go in `<scratch>/<your name>/`.
- Do not touch: gate blame, the unowned fix, `mcp/lane-owner.ts`, any park reason's meaning. They stay (spec §2.2).
- Provider parity: nothing here reads the account or provider.

## Interfaces

```ts
// packages/contracts/src/states.ts
export const ClaimKind = { Area: 'area', Hazard: 'hazard', Folder: 'folder' } as const;

// packages/db/src/store/claims.ts
/** The one claim every run that works in the project's own folder holds: one task's work is there at a time. */
export const FOLDER_CLAIM: ClaimRequest = { kind: ClaimKind.Folder, name: 'folder' };
```

- `scopeOf` scopes a `Folder` claim to the project, always.
- `claimAskOf` (`apps/daemon/src/scheduler/scheduler.ts`) puts `FOLDER_CLAIM` **first** in `requests`
  (`requests: [FOLDER_CLAIM, ...requests, ...parked, ...task.keptClaims]`) when the run's checkout is the project's
  folder: `claimScopeOfBatch(batch)` is undefined, and the run is neither a pass page nor a pass's setup task.
  `claimConflictIn` answers the first conflicting request, and the scheduler records that one as the need and words
  the wait line from it, so two folder tasks that also share an area must conflict on the folder, not the area.
- `owningClaim` (`apps/daemon/src/guard/owning-claim.ts`) never answers `Folder`: it owns no path.

## State and event table

The spec's §2.1 table, by heading "2.1 The rule". Rows are design, not a test list.

## Tasks

1. **The claim** (`2026-12-02-folder-turn/task-1.md`): the kind, the request at launch, the wait line, every switch
   over `ClaimKind`.
2. **A waiting occupant gives the folder up** (`2026-12-02-folder-turn/task-2.md`): `owedPark` for a run waiting on a
   person; the e2e.

Task 2 changes what task 1 built, so the same implementer does both.
