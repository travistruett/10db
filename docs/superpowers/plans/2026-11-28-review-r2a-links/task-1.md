# Task 1: the review commit and a detached worktree; settles unknown 11

Read the index's Brief and Global Constraints first. Size: Core (git, worktrees). Track A, first; runs beside
task 2 and needs nothing from it. About 250 lines.

**Files.**

- `apps/daemon/src/git/git.ts`: `keepReview` and `addDetachedWorktree`, beside `keepWork` and `addWorktree`;
  `git/worktree-list.ts` (a third owner kind); `git/index.ts`; `git/AGENTS.md`.
- New, `apps/daemon/src/review-preview/`: `review-commit.ts`, `index.ts`, `AGENTS.md`.
- `apps/daemon/src/pass/index.ts`: export what `review-commit.ts` reads and the entry lacks (`pageMatcher`,
  `readKeptRef`, `passBranch`, `sharedNeeded`). `pass/AGENTS.md`: the review ref.
- New tests: `apps/daemon/src/git/keep-review.test.ts`, `apps/daemon/src/review-preview/review-commit.test.ts`.

**Implements** (quoted at the end): `KeepReviewInput`, `keepReview`, `addDetachedWorktree`, `ReviewCommit`,
`makeReviewCommit`, `reviewRef`. **Calls:** `withRepoLock`, `withPrivateIndex` and `stage` as `keepWork` and
`chainCommit` use them; `foldHandEdits`, `sharedNeeded`, `passKeptRef`, `readKeptRef`, `pageMatcher`,
`Git.filesChangedBetween`, `Git.removeWorktree`, `Git.deleteKeptRef`.

**What to build.**

- **`keepReview`.** Under the repo lock: read the branch's tip; if `ref` exists, answer its commit; else read
  the tip's tree into a private index, lay each layer on in order (a path is set as `from` holds it and removed
  where `from` lacks it), write the tree, `commit-tree --no-gpg-sign` on the tip, and create `ref` by
  `update-ref` from the zero id. Refuse a `ref` outside `refs/10db/review/` and a path `checkPathName` refuses.
  It reads no folder file, so HEAD may be on any branch.
- **`addDetachedWorktree`.** `addWorktree`'s checks on the path (under the worktree root, not existing,
  Spotlight kept out), and the worktree is filled as `addWorktree` fills one: `--no-checkout --detach`, then
  `read-tree -m -u`, the absolute gitfile and the pin, so no hook or filter of the repository runs. It makes
  no branch.
- **A review link owns a worktree.** `worktree-list.ts`: `LOCK_REASON` and `lockedOwner` take a third kind,
  `rl_…`, and `reviewWorktreeLock(linkId)` builds the reason; task 3 passes it. `removeWorktree` then removes
  a review worktree as it does a batch's. The worktree sweep (`delivery/worktree-sweep.ts`) must go on
  leaving review worktrees alone: check that the new kind doesn't put them in its reach.
- **`makeReviewCommit`** picks the layers by the spec's "3.3 Which ref a link follows" table and calls
  `keepReview` at `reviewRef(link, generation)`:
  - the page is out of its pass (closed, taken out, discarded, abandoned, or the pass isn't Open): `none`;
  - signed off, or no kept commit: no layers (the tip);
  - open and unsigned: `foldHandEdits` first, when the folder is on the pass's branch; a folder off it skips
    the fold (`keepTurnWork` would throw `PassFolderOffBranchError`) and the kept commit is used as it is.
    Then one layer for each unlanded shared change up to
    `sharedNeeded(...).upTo`, in number order, with its chain commit and its paths, passing over what
    `landSharedChanges` (`pass/shared-chain.ts`) passes over. Then one layer from the kept commit with the
    page's own paths: `filesChangedBetween(tip, kept)` through `pageMatcher`, as `signOffSteps` computes them.
    Read `signOffSteps` steps 1 to 3 and keep the same order.
  - a needed hold still open in another page's turn (`sharedNeeded(...).openHolds` that aren't the page's):
    `waits`, with the hold.

  `deps` is `PassWorkDeps`, which `foldHandEdits` takes. The fold and the read of the layers run under the
  project's delivery job key (`jobKey({ projectId, worktreePath: null }, JobQueue.Cut)`), as `signOff` runs
  its steps, so a sign-off can't land between them.

  `throughTurn` is the page's last settled turn; R3 reads it. `keptSha` is the kept commit laid on, or null.
- **Unknown 11, measured by hand and recorded.** Never in the builder's checkout: a clone in the scratch folder.
  1. 10db's own UI: clone this repository, open a pass fixture with a script that drives the real `Git` (two
     pages, one shared change unlanded, one kept commit each), make the review commit, add a detached worktree,
     install with `pnpm install --frozen-lockfile --offline` and run `pnpm --filter @10db/desktop build`.
  2. One Next app: a project registered on this Mac that uses Next (`GET /projects`), else a fresh
     `create-next-app` in scratch; the same steps with `next build`.
  3. For each: does the tree build where the folder does; wall time and peak memory of one build
     (`/usr/bin/time -l`); the same with two builds at once; the worktree's size with `node_modules` (`du -sk`).
  - Write the numbers and the date in `review-preview/AGENTS.md`; task 3 sets the disk floor from them.
  - **The stop rule.** If the review commit's tree doesn't build where the page's folder does, for a reason in
    the tree (a missing shared file, a stale tip), stop track A and report what was missing. A slow or large
    build is recorded and doesn't stop anything.

**State-table rows:** "A link's life": the review commit waits on another page's turn; the page left its pass
before the commit.

**Tests.**

- **`git/keep-review.test.ts`,** a real repository in a temp directory, one file. The tree is the tip's with
  each layer laid on in order, a path a layer's commit lacks is gone, and the folder, index, HEAD and branch
  are untouched; a second call answers the same commit; after the kept ref the commit was laid from is deleted
  and `git gc --prune=now` runs, a detached worktree at the review commit still checks out; the worktree and
  the ref are removed by `removeWorktree` and `deleteKeptRef`; a `post-checkout` hook in the repository
  doesn't run when the worktree is added. Value card: `why_new=git and worktrees`;
  `no_claim`: that the tree builds.
- **`review-preview/review-commit.test.ts`,** beside `pass/sign-off.test.ts`'s fixture (a real repository and
  a real SQLite file), one test over the four rows of the spec's table: no kept commit; open and unsigned with a
  page file and an unlanded shared change (the tree equals what a sign-off then lands on the branch: sign the
  page off in the same fixture and compare trees); signed off; taken out (`none`). Value card:
  `why_new=git and worktrees`; `no_claim`: hand edits made during an open turn.

**Until this lands,** nothing makes a ref under `refs/10db/review/`.

**Spec:** "3.3 Which ref a link follows"; "9. Tests and docs" (Git and worktrees); "10. Unknowns" row 11.

## Quoted from the index

The index is the source; these are copied from it word for word.

```ts
export interface KeepReviewInput {
  readonly repo: string;
  /** The pass's branch: its tip is the commit's parent and its base tree. HEAD may be anywhere. */
  readonly branch: string;
  /** `refs/10db/review/<link>/<generation>`: created by compare-and-swap from nothing, never moved. */
  readonly ref: string;
  /** Laid on the tip's tree in order: each of `paths` as commit `from` holds it, gone where it lacks it. */
  readonly layers: readonly { readonly from: string; readonly paths: readonly string[] }[];
  readonly message: string;
}
/** An unsigned commit, never pushed, under the repo lock, through a private index. A ref that exists is
 *  answered as it is. No file, index, HEAD or branch is touched. */
keepReview(input: KeepReviewInput): Promise<{ sha: string; base: string }>;
/** A worktree at `commit` with a detached HEAD, under 10db's worktree root, filled as `addWorktree` fills
 *  one (no checkout, no hook, no filter, pinned); removed by `removeWorktree`. */
addDetachedWorktree(input: {
  repo: string; path: string; commit: string; lockReason: string;
}): Promise<string>;
// git/worktree-list.ts: a third owner kind, a review link (`rl_…`)
export function reviewWorktreeLock(linkId: ReviewLinkId): string;

// review-commit.ts
export type ReviewCommit =
  | { kind: 'commit'; sha: string; base: string; keptSha: string | null; throughTurn: PassTurnId | null }
  | { kind: 'waits'; hold: PassHoldDto } // a shared change it needs is held open in another page's turn
  | { kind: 'none'; reason: string }; // the page is out of its pass
export function makeReviewCommit(
  deps: PassWorkDeps, // it folds hand edits, under the project's delivery job key, as a sign-off does
  input: { linkId: ReviewLinkId; generation: number; taskId: TaskId },
): Promise<ReviewCommit>;
export const reviewRef: (linkId: ReviewLinkId, generation: number) => string;
```

`ReviewLinkId` is task 2's. Until task 2 merges, type the parameter as the string it brands and switch when
the branch has it.
