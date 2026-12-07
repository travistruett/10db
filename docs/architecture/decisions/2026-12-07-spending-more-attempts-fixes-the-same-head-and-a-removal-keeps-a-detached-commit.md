# Spend More Attempts fixes the same head again, and a worktree removal keeps a detached commit

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-12-06-a-conflict-gets-its-session-after-a-ci-fix-and-from-a-kept-worktree.md`
  (one head takes one CI fix)

## Decision

- **One CI fix of a head per round of attempts.** After Spend More Attempts or Change the Task, a head that
  already has a CI fix takes another. The write that makes it first clears `batches.ci_fix_kind` on the
  earlier CI fixes of that head, which takes them out of the unique index. The limit of one resolve step per
  head is as it was. A fix that cannot be cut, such as over a kept worktree with uncommitted changes, stops
  with the card that says why.
- **A removal keeps what only a detached HEAD named.** `Git.removeWorktree` and `removeHandMadeWorktree`
  first look at a detached worktree's HEAD. When no ref holds that commit, it is kept at
  `refs/10db/detached/<commit>`; when it cannot be kept, the worktree stays. 10db never deletes these refs.
- **Providers.** The same on a Claude plan, Claude through Bedrock or an API key, and a ChatGPT/Codex plan.

## Why

The builder asked for more attempts, and a head that no fix changed is the one they are about. The index
refused the insert, so the round failed and nothing said so.

10db detaches a kept worktree to hand its branch to a session, so a commit the builder makes there is on no
branch. The worktree is clean afterwards, and removing it took the only name the commit had.

Turned down: changing the index with a migration (nothing reads `ci_fix_kind`, and a revert cannot undo a
migration); keeping the commit only where a batch's worktree is retired (the sweep, a repair and the
builder's Remove worktree answer remove worktrees too); keeping such a worktree with a card (the commit is
all there is to keep, and a ref holds it without stopping anything).

The cost: a ref stays for each such commit, and nothing in the app lists them. Commits left behind by moving
a detached HEAD elsewhere are not covered, as in any git checkout.
