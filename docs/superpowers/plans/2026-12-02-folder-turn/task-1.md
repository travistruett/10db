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

## What it must do

- A run whose checkout is the project's folder holds `FOLDER_CLAIM` from its launch write until its claims are
  released (done, parked, or yielded while waiting with nothing uncommitted). A run in a batch worktree or a pass
  page never asks for it.
- A second folder run of another task waits on a claim conflict; its line names the holder's task and Your Folder.
- A finished run of the same task hands the claim over as it does its areas (`takenOver`).
- Kept work: `recordKeptWork`'s claims are the claims that own paths, so `Folder` is not among them. A start asks
  for it anyway, through `claimAskOf`.
- A pull-request batch in the folder: its lanes each ask for the claim, so they run one at a time.
- Runs already running when the daemon updates hold no folder claim. Recovery grants it to each unfinished folder
  run that holds claims or a session, oldest first; where two tasks already share the folder, the second keeps
  running without it and the claim goes to the first. Nothing is stopped.

## Tests (only these)

- One test in `apps/daemon/src/scheduler/scheduler.test.ts`, extended from an existing two-task case: two folder
  tasks with different areas, the second waits on the first and launches when it finishes; a task in a worktree
  batch launches beside the first. Prove it red first. Value card `why_new=scheduler claims (core)`.
