# A finished batch's clean kept worktree gives up the pull request's branch

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-12-06-a-conflict-gets-its-session-after-a-ci-fix-and-from-a-kept-worktree.md`

## Decision

- **Which worktrees.** A finished (shipped, closed or abandoned) batch's worktree that holds the pull
  request's branch and has no uncommitted or untracked file is detached at its commit, writing no file
  (`delivery/kept-worktree-branch.ts`). Git-ignored files stay where they are.
- **A catch-up** does this for an earlier CI fix's or resolve step's kept copy.
- **A fix batch's cut** does it for those and for the root batch's kept worktree, only while the branch has
  no commit the failing head lacks.
- **What keeps the branch, with a card.** A copy with uncommitted or untracked work, a batch that has not
  finished, and a checkout 10db did not make. A conflict's resolve step still detaches the root's own kept
  worktree with uncommitted work in it, as before.
- **Saying so and taking it back.** An Activity notice names the folder. The root's worktree goes back on the
  branch at a later catch-up; an earlier fix's copy stays detached.
- **A catch-up waits** while a fix of the pull request runs and the root's kept worktree still has the branch,
  so nothing is merged in a worktree the fix's cut may detach.
- **Providers.** The same on a Claude plan, Claude through Bedrock or an API key, and a ChatGPT/Codex plan.

## Why

Both cases raised a card with nothing tried: a kept copy of an earlier fix stopped the next resolve step, and
the root's kept worktree refused every CI fix. A worktree kept for files such as a hand-made `.env` loses
nothing by being detached.

Turned down: detaching a copy with uncommitted work here too. The resolve step already does so for the
root's own worktree, but a fix's copy is left half done by the session that wrote it, and is the builder's to
look at on its branch.
