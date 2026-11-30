# Task 10: Close and Discard retire the copy; a pass with nowhere to merge lands by fast-forward

Read the index's Brief and Global Constraints first. Size: Core (git landings, worktrees, recovery). Track A,
after tasks 4 and 5 (and task 7 for `PassApps.stop`). About 550 lines.

**Files.**

- `apps/daemon/src/pass/close.ts`: steps 5 and 7 (spec §6.3, §6.4); the close notices for each wait.
- `apps/daemon/src/pass/fast-forward.ts`: removed, with its `pass-branch-moved` notice and `paste-command.ts`'s
  use for it.
- `apps/daemon/src/delivery/pass-settle.ts`: settle on merge; the realign and Move card go.
- `apps/daemon/src/pass/abandon.ts`: the folder half goes (spec §6.6); `PassAbandonedDto.folder` removed.
- New `apps/daemon/src/delivery/pass-retire.ts`: retiring (spec §6.5), called once the pass is `CLOSED` or
  `ABANDONED`, and from `resumePassWork` for a copy left `retiring`.
- `apps/daemon/src/pass/merged-open.ts`: the follow-on pass opens through `openPass`, so it gets its own copy.
- `pass/AGENTS.md`, `delivery/AGENTS.md`.

**Calls:** `Git.mergeIntoBranch`, `Git.promoteFastForward` (its `Promotion` outcomes), `Git.classifyFolder`
(the local copy landing spec §8), `getPassLanding`, `setPassLanding`, `createCopyTeardown().run`,
`retireWorktree`, `PassApps.stop`, `forgetCopyStorageState(dataDir, projectId, copyId)` (never
`forgetStorageState`, which drops the project's own sign-in; skipped when the copy id is null), `patchPassCopy`, `pass/reopen.ts` for Ask Agent to Fix on
a signed-off page.

**State-table rows:** L, M, N, O, P, Q, R, S.

**What to build** (spec §6.3-§6.6):

- **Pull request project** (M, Q): step 7 records itself and moves nothing; `CLOSED` until the pull request
  merges, then `SETTLED`. No Move card, no realign.
- **Nothing can merge** (N, O, P):
  - Step 3 merges `refs/heads/<base>` into the pass branch in the copy when the tip lacks it, before the
    take-outs. A conflict aborts the merge in the copy, reopens the pass as a failed close gate does, and posts a
    red `close` notice naming the files, offered with Ask Agent to Fix to the page owning most of them.
  - Step 5: the gate in the copy, bound to C, with the pass's copy id; not clean at C, a scratch worktree of C.
    `passGateKind`'s `FolderAtClose` is renamed for the copy.
  - Step 7: the landing loop on `PassLanding`, each sub-step written before it acts. `promoting` calls
    `promoteFastForward({ repo: project.repoPath, branch: project.baseBranch, expected: T, candidate: C })`;
    `base_moved` → `land_attempt + 1`, `merging` then `gating` again inside step 7 (a conflict is step 3's
    reopen), and on the fourth race `base_moving`, retried once the base is still for 10 minutes; `off_base`,
    `in_the_way` (Save and Clear as the landing's card offers) and `index_locked` are waits, one header notice each
    with Continue Close; `filters` and `unclear` stop the close with a notice. No command in any notice.
  - Step 7 runs on `jobKey(batch, JobQueue.Ship)`. A wait writes itself and ends the job; the folder watcher (HEAD,
    the base, a named path) and a one-minute timer queue it again.
  - Recovery: a pass with `land_step: promoting` runs `classifyFolder` with the stored T and C before anything
    else and acts on its row; `merging` or `gating` runs again from the copy's head.
  - Abandon is refused only while `land_step` is `promoting`; in a wait, Discard clears the landing.
  - T..C touching `migrations` raises the copy landing's migrations card; touching `deps` raises the built
    install notice for Your folder. Neither stops the landing.
- **Retire** (K, L, M, P, S): the batch is in a finished state first (`retireWorktree` does nothing otherwise,
  `worktree-cleanup.ts:85`; a CUTTING batch of a pass discarded before ready goes to `ABANDONED`); and a pass's
  batch is passed over by `settleBranch`'s abandoned-branch card (`branch-cleanup.ts:72-79`), since the pass
  branch stays. Then `copy_state: retiring`; `PassApps.stop`; the pinned teardown in a scratch worktree of
  `teardown_sha` with the copy id, as `retireCopy` runs a local copy's; then `retireWorktree`; then `gone` and the
  storage state forgotten. A failed teardown keeps the worktree and raises the built teardown card with Retry (S).
  The pass branch and its pull request stay. `resumePassWork` goes on with a copy left `retiring`.
- **Discard after ready** (L): the built steps in the copy, then retire. No put-back into Your folder, no Move, no
  `pass-abandon` folder card.
- **Merged while open** (R): `merged-open.ts`'s follow-on opens through `openPass`, so it gets its own copy.

**Tests** (real git repositories in a temp directory, each fixture setting the maintenance config
`.claude/rules/testing.md` names):

1. `pass/close.test.ts`, local delivery: a pass with one committed page closes; `build` in Your folder (checked
   out, with an unrelated uncommitted edit) fast-forwards to the pass tip, the edit survives, and the copy's
   worktree is gone. `Value: protects=a local pass lands into Your folder by fast-forward only; fails_when=the
   close merges in Your folder, drops the builder's edit or leaves the copy; why_new=git merges; no_claim=the gate`.
2. Same file: the builder's uncommitted edit sits at a path the pass changes; the close waits with a notice naming
   the path, writes nothing in Your folder and holds no queue (a Board copy's landing in the ship queue runs
   meanwhile), and goes on after the edit is committed. `Value: protects=a local landing never overwrites the
   builder's edit and never blocks other landings; fails_when=in_the_way is ignored or the wait holds the queue;
   why_new=data loss; no_claim=Save and Clear`.
3. Same file: `build` moves (a commit on it) between step 5 and step 7; step 7 merges it into the pass branch in
   the copy, gates again and lands, with the close step never recorded backwards. `Value: protects=a moved base
   doesn't strand a local close; fails_when=base_moved loops or throws on setCloseStep; why_new=stuck-state in git
   landings; no_claim=conflicts`.
4. `pass/abandon.test.ts`: Discard of a pass with one committed and one unsigned page removes the copy, keeps the
   branch at the committed page, and leaves Your folder byte-identical. `Value: protects=Discard removes the copy
   and keeps committed work; fails_when=retire deletes the branch or touches Your folder; why_new=worktrees;
   no_claim=teardown`.

Delete the tests of D8, the realign, the Move card and the folder half of Abandon. The landing's state columns
are a provisional forward migration (Global Constraints) if task 2 didn't add them.

**Spec:** §6.3-§6.6, §10, §11 rows L-S.

**Done when** the four tests are green after red, related close, abandon and settle tests pass, and in the dev
window an Ampsio-like local project's pass merges into its base with Your folder on it.
