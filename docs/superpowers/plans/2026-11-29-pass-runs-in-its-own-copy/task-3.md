# Task 3: open cuts the pass's copy; recovery and Try Again for the cut

Read the index's Brief and Global Constraints first. Size: Core (worktrees, recovery). Track A, after tasks 2
and 4 (task 4 makes every pass call follow `passCheckout`, so this card's flip keeps sign-off and the rest
working). About 500 lines.

**Files.**

- `apps/daemon/src/delivery/pass-open.ts`: the open's write and job (spec §4.1 steps 1-4).
- `apps/daemon/src/delivery/pass-copy.ts` (task 4 made it with `passCheckout`): `cutPassCopy`, `preparePassCopy`.
- `apps/daemon/src/delivery/worktree-cut.ts`: split the worktree steps (branch, locked worktree, seed and
  install) out of `cutWorktree` so `cutPassCopy` calls them without the batch-start cards; the pull request
  checks run only for a pull request project.
- `apps/daemon/src/delivery/pass-stack.ts`: `stackTarget` answers the start commit (spec §4.1 step 2).
- `apps/daemon/src/delivery/copy-id.ts`: `copyIdForBatch` answers `passes.copy_id` for a batch with a `pass_id`.
- `apps/daemon/src/pass/put-back.ts`: its repo is the copy.
- `apps/daemon/src/delivery/recover.ts`: step 1 (`:187-220`) skips a batch with a `pass_id`.
- `apps/daemon/src/scheduler/pass-launch.ts` and `scheduler/scheduler.ts` (`passPageRuns`): a launch fact "the
  pass's copy is `ready`"; a page whose copy is not ready stays queued with its message kept (row T).
- `apps/daemon/src/pass/close.ts`: Close Pass is refused (409) before the copy's first `ready` (row U).
- `apps/daemon/src/pass/resume.ts`: a pass whose batch is `CUTTING`, or whose copy is `making`, `starting` or
  `setting_up`, goes on through `preparePassCopy` at start-up.
- `apps/daemon/src/api/` and `ApiServices`: `POST /passes/:passId/copy/retry`.
- `apps/daemon/src/daemon/start.ts`: wire `preparePassCopy`'s deps (task 7 and 8 fill `apps` and `setup`; until
  they merge, `apps.ensure` answers `{ up: true, appUrl: null }` and `setup.run` answers `cannot`).
- `apps/daemon/src/delivery/AGENTS.md`, `apps/daemon/src/pass/AGENTS.md`.

**Implements:** `PassCopyCut`, `passCheckout`, `cutPassCopy`, `preparePassCopy`, `PassCopyDeps`, the retry
route. **Calls:** `insertPass` (with `copyId: copyIdOf(batchId)`), `patchPassCopy`, `passCopyFacts`,
`seedAndInstall`, `worktreePathFor`, `madeWorktreeRoot`, `Git.fetch`, `Git.trackingTip`, `PassApps.ensure`,
`CopySetup.run`.

**State-table rows:** A, B, H, K, T, U; spec §10's first row.

**What to build.**

- **The open's write** (spec §4.1 step 1): the pass `OPEN` with `copy_state: making` and its copy id, the batch
  `CUTTING` with `worktree_path` and `base_sha`, the tasks, their workstreams and their claims, scoped to the
  batch (`acquireClaims` with the batch's scope, as a worktree batch's lanes claim), and the project's
  `copyTeardownCommand` pinned with the start as `teardown_sha` and its ref. No git runs before it.
- **Queues** (spec §4.1 "Queues"): only that write is in the project's delivery queue. The cut is a job on
  `jobKey(batch, JobQueue.Cut)`; the app and setup steps run outside every delivery queue (`preparePassCopy`
  awaits `PassApps.ensure` and `CopySetup.run` from its own async, not inside `ctx.jobs.run`).
- **The run**, never under Your folder's repo lock: `preparePassCopy` runs the cut (`making`), then the batch
  `OPEN`, then the app (`apps.ensure`; `starting`), the setup when the app answers `stack` (task 8, which resets
  the copy when it ends), then `putting_back` is written and, last, joining tasks' saved work is put back into the
  copy, then `ready` and `pass.changed`. A restart at `putting_back` only reruns the put-back (safe to repeat) and
  writes `ready`; it never re-enters the app step, the setup or a restore. Each state is written before its step acts, so a restart goes on from it.
- **A failed cut or install** (row B): remove what this try made (worktree, branch), as a refused cut's undo does,
  then `copy_state: failed` with `failedStep`, a plain `problem` ("10db couldn't make a copy of <project>: the
  packages didn't install"), and the install log's masked last lines as `tail`. No Inbox card: the start page
  shows it (task 12).
- **Discard before ready** (row K): Abandon of a pass whose copy never reached `ready` stops the cut job or the
  setup (`CopySetup.run`'s signal), then goes straight to `ABANDONED` and task 10's retire (the pinned teardown
  runs when one is pinned). Until task 10 merges, it removes the worktree with `retireWorktree`.
- **Try Again** (row H): `POST /passes/:passId/copy/retry` queues `preparePassCopy` from the failed step; 409
  unless the pass is `OPEN` and its copy `failed`.
- **Recovery:** at start-up, `resumePassWork` queues `preparePassCopy` (never awaits it, so an install, an app
  start or a setup holds up nothing after it in start-up) for each live pass whose copy is not `ready`, `failed`,
  `retiring` or `gone`. Its existing `putBackAgain` (`pass/resume.ts:93-95`) runs only for a pass whose copy is
  `ready`: before that the copy's own run does the put-back, after any restore. A `CUTTING` batch is cut again after removing any half-made worktree.
- `openPass`'s answer: `PassOpenedDto` keeps `pass`, `batch` and `waiting` (task 5 drops `dirt` and
  `aheadOfBase`; until then write `[]` and `null`).

**Tests** (real git repositories in a temp directory; `createDeliveryHarness` or the pass-open test's harness):

1. `pass-open.test.ts`, one new case: an open on a project with a pull request base cuts a worktree on the pass
   branch at `origin/<base>`, while Your folder sits on another branch with an uncommitted edit and an untracked
   file; Your folder's HEAD, index (`git ls-files -s`), status and the two files are byte-identical after the
   open, and the copy is `ready` (fake `apps`). `Value: protects=a pass opens in its own copy and never touches Your
   folder; fails_when=the open writes, switches or reads Your folder's tree; why_new=worktrees; no_claim=the app
   starts`.
2. The same file, one case for recovery through the real start-up order: the job is stopped after the open's
   write (abort before the cut ends); a new start runs `resumePassWork` and then `recoverBatches`, in
   `daemon/start.ts`'s order (`:3013`, `:3021`); the batch is neither deleted nor cut under a batch branch, a half-made worktree is
   removed first, and the pass reaches `ready` on its own branch.
   `Value: protects=a restart mid-cut finishes the copy; fails_when=a CUTTING pass batch is left or cut twice;
   why_new=recovery; no_claim=install failures`.

This card deletes the existing tests the flip invalidates (the `pass-open.test.ts` cases about the dirt, the
folder's checks and `openPassBranch`, and any that assert the pass in Your folder), naming them in the commit
body, so the integration branch stays green; task 5 removes the code they covered. The e2e keeps passing with
the stub `apps` (`{ up: true, appUrl: null }`).

**Spec:** §3, §4, §10.

**Done when** the two tests are green after being shown red, related tests pass, and a pass opened in the dev
window shows its copy under `~/.10db/worktrees` (or the dev data's worktree root) with Your folder untouched.
