# Task 4: every pass git call, the watcher and the folder card follow the copy

Read the index's Brief and Global Constraints first. Size: Core (git). Track A, after task 2 and before task 3.
About 350 lines, mostly one-line changes of the repository argument. A refactor: while a pass's batch has no
worktree, `passCheckout` is Your folder, so nothing changes and every existing test stays green.

**Files.** New `passCheckout` in `apps/daemon/src/delivery/pass-copy.ts` (the batch's `checkoutOf`; task 3
adds the rest of that file). `apps/daemon/src/scheduler/pass-launch.ts`, `scheduler/scheduler.ts`
(`passPageRuns`) and `runner/runner.ts`: `folderOn` reads HEAD of `passCheckout`, not of `project.repoPath`.
`apps/daemon/src/pass/*.ts` and `apps/daemon/src/delivery/pass-*.ts`: each of the 83 uses of
`project.repoPath` (`grep -n repoPath apps/daemon/src/pass/*.ts apps/daemon/src/delivery/pass-*.ts`) is read and
either moved to `passCheckout(db, pass)` or kept, with the reason in the commit body. Also
`apps/daemon/src/review-preview/review-commit.ts` (the fold), `apps/daemon/src/watcher/watcher.ts` and
`watcher/pass-writes.ts`, `apps/daemon/src/pass/folder.ts` and `cards.ts` (the folder card), the module
`AGENTS.md` files.

**Implements:** `passCheckout`. **Calls:** `Git.keepWork`, `Git.landPaths`, `Git.hashOnDisk`, `Git.changedPaths`,
`checkoutOf`.

**State-table rows:** none of spec §11 (this is where the pages already work); spec §6.1 and §6.2.

**What to build.**

- **Move** every call that reads or writes files, the index or HEAD: `keepTurnWork`, `keepNamedPaths`,
  `foldHandEdits` (`hand-edits.ts`), take-out's put-back (`take-out.ts` step 4), sign-off's `landPaths` and
  `landSharedChanges`, the unowned files at close (`unowned.ts`, `close-lists.ts`), the turn files
  (`turns.ts`), `shared-hold.ts`'s reads of disk, the review commit's fold, and `start-preview.ts`'s page reads.
  Calls that only read or write refs and objects may stay on the main checkout; prefer the copy when in doubt,
  since both see the same refs.
- **The lock.** A call moved to the copy takes the copy's repo lock (`withRepoLock` is per checkout path).
  Check that no pass step holds the main checkout's lock and then calls a moved function (a deadlock), and that
  `landPaths`' compare-and-swap still guards the branch from both sides.
- **The watcher** reads a pass lane's writes in the copy (`checkoutOf` already gives it): check that the folder
  watch for a pass is rooted at the copy and that a hand edit there folds into the owning page (W10).
- **The folder card** (`pass/folder.ts`) reads HEAD in the copy and says "The pass's copy is on another branch";
  its Switch Back is the built switch in the copy. `PassFolderOffBranchError`'s words name the copy.

**Tests.**

1. `pass/sign-off.test.ts`, one new case on a real repository with the pass's batch given a worktree by the
   test's harness (task 3's open does it once it merges; here the harness adds the worktree and sets
   `worktree_path`, through the store, as a cut would): a page's turn writes a
   file in the copy, sign-off lands one commit on the pass branch from the copy, and Your folder (another branch,
   one uncommitted edit) is byte-identical after. `Value: protects=a sign-off lands from the pass's copy;
   fails_when=a pass git call runs in Your folder; why_new=git merges/worktrees; no_claim=take-out and hand edits`.

Existing tests keep passing unchanged: they open a pass in Your folder, which `passCheckout` still names until
task 3.

**Spec:** §6.1, §6.2.

**Done when** no pass call that touches files names `project.repoPath`, the new test is green after red, and the
related pass tests pass.
