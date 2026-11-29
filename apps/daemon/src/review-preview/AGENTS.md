# apps/daemon/src/review-preview

What a review link builds and serves on the Mac (review loop spec "3.3 Which ref a link follows", "3.4 The
preview adapter"). Built: the review commit. Designed: the guest build (R2a's card 3).

- `review-commit.ts` (`makeReviewCommit`, `reviewRef`): a generation's commit is what Sign Off would put on the
  pass's branch for the page now, kept by `Git.keepReview` at `refs/10db/review/<link>/<generation>`. It runs
  as a job under the project's delivery key (`jobKey(..., JobQueue.Cut)`), as `signOff` does, so no sign-off
  lands between its fold and its read of the layers. By the spec's table: a page out of its pass, or a pass
  not Open, is `none`; a signed-off page, or one with no kept commit, is the tip with no layers; an open,
  unsigned page waits (`waits`) on a needed hold still open in another page's turn, else folds its hand edits
  (skipped while Your folder is off the pass's branch: `PassFolderOffBranchError` is caught and the kept
  commit stands) and lays on each unlanded shared change up to `sharedNeeded(...).upTo` in number order,
  passing over what `landSharedChanges` passes over and a hold the page's own open turn has not kept, then
  the kept commit's page files (`filesChangedBetween(tip, kept)` through `pageMatcher`), as `signOffSteps`
  steps 1 to 3 do. A ref that exists is answered as it is, so a rerun makes nothing new. `throughTurn` is the
  page's last settled turn of its run.
- Nothing else makes a ref under `refs/10db/review/`. The link that made one removes it when its generation
  ends (`Git.deleteKeptRef`), with its worktree (`Git.removeWorktree`).
