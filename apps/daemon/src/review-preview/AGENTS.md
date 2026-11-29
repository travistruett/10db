# apps/daemon/src/review-preview

What a review link builds and serves on the Mac (review loop spec "3.3 Which ref a link follows", "3.4 The
preview adapter"). Built: the review commit. Designed: the guest build (R2a's card 3).

- `review-commit.ts` (`makeReviewCommit`, `reviewRef`): a generation's commit is what Sign Off would put on the
  pass's branch for the page now, kept by `Git.keepReview` at `refs/10db/review/<link>/<generation>`. It runs
  as a job under the project's delivery key (`jobKey(..., JobQueue.Cut)`), which serializes it with Sign Off,
  take-out, discard, Close Pass and Abandon, so none of them lands or deletes between its fold and its read
  of the layers. A turn's end (`runner/pass-turn.ts`: its holds kept, then `keepTurnWork`), the commit tool's
  early keep and the runner's fold before a message are not under that key and may run meanwhile. By the
  spec's table: a page out of its pass, or a pass not Open, is `none`; a signed-off page, or one with no kept
  commit, is the tip with no layers; an open, unsigned page folds its hand edits (skipped while Your folder is
  off the pass's branch: `PassFolderOffBranchError` is caught and the kept commit stands), reads its kept
  commit, then reads `sharedNeeded` once, with no wait before the layers are picked from it: a needed hold
  open in another page's turn is `waits`; else each unlanded shared change up to `upTo` in number order,
  passing over what `landSharedChanges` passes over (an empty or dropped change, a drop) but laying on one
  the page's own open turn kept (the commit tool's `keepHold(..., { keepOpen: true })`), then the kept commit's
  page files (`filesChangedBetween(tip, kept)` through `pageMatcher`), as `signOffSteps` steps 1 to 3 do.
  The commit's trailers `10db-kept` and `10db-turn` (`none` when null) name its kept commit and the page's
  last settled turn of its run (`throughTurn`), and are read back from the commit: a ref that exists, made
  before a restart, is answered with the facts it was made from.
- Nothing else makes a ref under `refs/10db/review/`. The link that made one removes it when its generation
  ends (`Git.deleteKeptRef`), with its worktree (`Git.removeWorktree`).
- Unknown 11, measured 2026-11-28 on an M2 Pro (10 cores, 32 GB), Apple Git 2.50.1, pnpm 12.16.1, on a clone of
  this repository: a pass branch with two pages' kept commits (`Git.keepWork`) and one unlanded shared change
  (`Git.chainCommit`), each page's review commit (`Git.keepReview`) in a detached worktree
  (`Git.addDetachedWorktree`), `pnpm install --frozen-lockfile --offline`, then `pnpm --filter @10db/desktop build`.
  - The review commits built where the folder did (exit 0), and a page whose file imports the shared change
    failed with that change left out (rolldown `MISSING_EXPORT`): the shared layer is what makes it build.
  - One build: 13.4 s wall, 2.98 GB peak resident (`/usr/bin/time -l`, the largest child). Two at once: 13.1
    and 14.2 s, 2.95 and 3.02 GB each, 14 s for the pair. The offline install: 2.1 s.
  - A worktree with its install: 1,485,528 KB by `du -sk`, 1,354,284 KB of it `node_modules`, which pnpm
    clones from its store on APFS, so `du` counts blocks the store shares: an upper bound.
  - The Next app was not measured: `create-next-app` in scratch, and a clone of a Next project on this Mac,
    were both refused by the unattended run's auto mode. Its numbers are still owed.
