# apps/daemon/src/review-preview

What a review link serves from the Mac (review loop spec "3.3 Which ref a link follows"). Built: the review commit,
and the project's own app running in a copy at that commit. Designed: a link that follows its page's later work.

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
  ends (`Git.deleteKeptRef`), after its copy.
- `shared-apps.ts` (`createSharedApps`): the app behind each link. It is held through the app runtime (`AppTargetKind.Share`),
  so a share starts, signs in, counts its memory and stops like every other copy
  (`docs/architecture/decisions/2026-12-21-a-share-runs-the-projects-own-app-in-a-copy.md`); this module proves it, watches it
  and brings it back.
  - **`serving` is the one answer to "where is this app".** It lives in memory and is set only while the lease is held and
    `holdsPort` said yes, so the door and the note pictures never learn an address from an earlier run or daemon. It
    is null from the first line of `clear`, `end`, `stop` and of a lost port, before anything stops, and `doorFollows` is
    awaited before the lease is let go: the door closes before another process can take the port.
  - A first start also loads the link's page twice: as plain HTTP with the sign-in's cookies (`route-check.ts`: status,
    five same-origin redirects, framing) and in the pinned browser (`GuestPageCheck`: blank, missing-page and
    sign-in pages). A restart skips both. A route that needs a sign-in which left no cookie fails in words.
  - A look every 10 s asks `holdsPort` again; every doubt is a no, asked twice. A no takes the app out of the door and starts
    it again in the same copy within `restart-budget.ts`'s budget (waits of 2, 30, then 120 s). A restart waits
    for memory (`untilRoom`) and never fails for it; a first start with no room fails in the runtime's words. Past the budget it is
    `onLost`.
  - `clear` removes the copy with everything reviewers did in it and keeps the review commit (Start Over); `end` removes
    both and marks the generation Ended. Each waits for a start under way, and is safe to repeat.
  - `stop` (shutdown) only aborts. The runtime stops the apps once the door has closed. A copy whose generation is Live stays on
    disk for the next daemon (`app-runtime/AGENTS.md`).
- The review commit's hand-edit fold, kept-ref reads and `keepReview` run in the pass's checkout (`passCheckout`: its copy once the batch has one, else Your folder).
