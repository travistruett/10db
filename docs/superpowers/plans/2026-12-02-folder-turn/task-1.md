# Task 1: the folder claim

Read the index's brief, Global constraints and Interfaces first. Spec section: "2.1 The rule".

## Files

- `packages/contracts/src/states.ts` (`ClaimKind`), regenerate `packages/contracts/generated/` if it drifts.
- `packages/db/src/store/claims.ts` (`FOLDER_CLAIM`, `scopeOf`), exported through the package entry point.
- `apps/daemon/src/scheduler/scheduler.ts` (`claimAskOf`; the claim wait around `waitForClaim`).
- `apps/daemon/src/scheduler/queue-waits.ts` (the wait line for a `Folder` claim: "waits for <task> in Your Folder").
- Every file that branches on `ClaimKind`: `grep -rn "ClaimKind\." apps packages`. The exhaustive-switch lint names
  the switches. For each, decide and say in your report: the `Folder` kind owns no path (guard, judge, watcher,
  `folder-owners.ts`, `owningClaimsOf` in `runner/lane-park.ts`), is never asked for by `request_claim`
  (`mcp/tools.ts` refuses it), and is shown in the desktop's claim lists as "Your Folder" with no name.

## Signatures

```ts
// packages/contracts/src/states.ts
export const ClaimKind = { Area: 'area', Hazard: 'hazard', Folder: 'folder' } as const;
// packages/db/src/store/claims.ts
export const FOLDER_CLAIM: ClaimRequest = { kind: ClaimKind.Folder, name: 'folder' };
// apps/daemon/src/scheduler/scheduler.ts, claimAskOf's answer
requests: [FOLDER_CLAIM, ...requests, ...parked, ...task.keptClaims],
```

Known places a kind that owns no path breaks today:

- `checkClaimedNames` (`packages/db/src/store/projects.ts`, about line 270) indexes a two-key record by claim kind:
  with a folder claim held, saving areas or hazards would throw. It must skip the folder claim.
- `apps/daemon/src/watcher/strays.ts` (about line 245) and `scheduler.ts` (about line 393) read "not area" as
  hazard.

## What it must do

- A run whose checkout is the project's folder holds `FOLDER_CLAIM` from its launch write until its claims are
  released (done, parked, or yielded while waiting with nothing uncommitted). A run in a batch worktree or a pass
  page never asks for it.
- A second folder run of another task waits on a claim conflict; its line names the holder's task and Your Folder.
- A finished run of the same task hands the claim over as it does its areas (`takenOver`).
- Kept work: `recordKeptWork`'s claims are the claims that own paths, so `Folder` is not among them. A start asks
  for it anyway, through `claimAskOf`.
- A pull-request batch in the folder: its lanes each ask for the claim, so they run one at a time.
- Runs that hold claims from before the update hold no folder claim. First find out whether a restart sends every
  unfinished run back through the scheduler's launch write (`apps/daemon/src/recovery/recover.ts`): if it does, the
  claim is granted in queue order there and nothing more is needed; say so in your report with the lines. If a run
  can resume holding its old claims without that write, grant the folder claim in recovery to each such folder run,
  oldest first, and leave a second task that already shares the folder running without it. Nothing is stopped.

## Tests (only these)

- One test in `apps/daemon/src/scheduler/scheduler.test.ts`, extended from an existing two-task case: two folder
  tasks that share an area, the second waits on the first's folder claim (not the area) and launches when it
  finishes; a task in a worktree
  batch launches beside the first. Prove it red first. Value card `why_new=scheduler claims (core)`.
