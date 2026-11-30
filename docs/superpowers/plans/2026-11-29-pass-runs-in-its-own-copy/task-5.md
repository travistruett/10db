# Task 5: remove W9, the dirt and opening's folder checks

Read the index's Brief and Global Constraints first. Size: Core (claims, recovery, migrations). Track A, after
task 3, alone (it edits the watcher, `pass/cards.ts` and `pass/start-preview.ts`, which task 4 touched). About 900
lines removed, 150 changed. Dropping `pass_dirt` is a provisional forward migration (Global Constraints).

**Files.**

- W9: `packages/contracts/src/passes.ts` (`passHoldsFolder`, `PASS_FOLDER_WAIT_*`, `PASS_PR_WAIT_LINE`),
  `packages/contracts/src/folder-hold.ts` (`FolderHolderKind.PassOpen`, `PassClosed`), `packages/db/src/store/passes.ts`
  (`passHoldingFolder`; `listLivePasses` reads `OPEN_PASS_STATES` plus closed-unsettled), `apps/daemon/src/placement/propose.ts`,
  `apps/daemon/src/delivery/start.ts`, `delivery/kept-work-start.ts`, `apps/daemon/src/scheduler/scheduler.ts`,
  `apps/daemon/src/folder-hold/hold.ts` and `exclusion.ts`, `pass/cards.ts`.
- The dirt: `packages/db/src/schema.ts` (`pass_dirt`), its store, `pass/put-back.ts` (it imports `passDirtRef`
  at line 9; its `before` becomes `former.startSha`), `PassDirtEntry`, `PassOpenedDto.dirt`,
  `passDirtRef`, `Git.openPassBranch`, `Git.undoPassBranch`, `delivery/pass-recover.ts` (whole file),
  `watcher/watcher.ts` and `watcher/pass-writes.ts` (`accountedAt`'s dirt half).
- Opening: `delivery/pass-open.ts` (`refuseOpen`'s folder checks, `returnBranchProblem`, the folder hold,
  `input.wait`), `PassOpenRequest.whenBusy`, `PassWhenBusy`, `pass/pending-open.ts`, `pass/open-when-busy.ts`,
  `FolderDto.pendingOpen`, `PassOpenedDto.aheadOfBase`, `pass/start-preview.ts` (the lacks and refusals the spec
  §9 lists, and each page's changed files in the folder).
- `move-copy.ts`: the hazard trigger (spec §9); the preview-broken trigger stays.
- The desktop's reads of each removed field (`StartPass`'s `whenBusy` buttons, `PendingOpenLine`, the
  ahead-of-base ask, the closed pass's Move line), so it compiles; task 12 does the screen.
- Every `AGENTS.md` naming a removed piece; `tests/repo` checks that name a removed file.

**State-table rows:** none; spec §9.

**What to build.** The removals. Two behaviours are new, both falling out of them:

- A Your-folder task launches while a pass is open, as if no pass existed (no placement proposal, no wait
  notice). A run left holding the old `workbench-pass` notice has it cleared at start-up.
- A pass lane's `request_claim` for `migrations` or `deps` is granted as any copy lane's is (a `deps` claim is
  per copy, `copyHazardNames`); after an `install_dependencies` in the copy, task 7 restarts the app.

**Tests.**

1. `scheduler` (real SQLite, the scheduler's own harness): with a pass open in the project, a queued Your-folder
   task launches and carries no wait notice. `Value: protects=a pass never holds Board work; fails_when=W9's wait
   comes back through placement or the scheduler; why_new=claims; no_claim=claims across checkouts`.

Delete every test whose subject is removed: the dirt, the folder's refusals, `whenBusy` and pending opens, the
dirt-ref recovery, W9's placement and notices, the hazard Move card. Name each deleted file or case in the commit
body.

**Spec:** §4 (opening's checks), §6.2 (the watcher), §9.

**Done when** `grep -rn 'passHoldsFolder\|pass_dirt\|whenBusy\|openPassBranch' apps packages` finds nothing but
the removed history in decision files, the new test is green after red, and related tests pass.
