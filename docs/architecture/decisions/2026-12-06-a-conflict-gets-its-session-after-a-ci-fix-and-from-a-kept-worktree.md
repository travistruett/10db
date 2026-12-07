# A conflict gets its resolve session after a CI fix of its head, and from a kept worktree

- **Date:** 2026-12-06
- **Amends:** `decisions/2026-12-04-a-lane-resolves-a-pull-requests-conflict-before-any-card.md` (its two
  cases where no session was made)

## Decision

- **A CI fix of the same head.** One head takes one CI fix and one resolve step. A fix batch stores which
  it is (`batches.ci_fix_kind`), and `(ci_fix_of, ci_fix_head, ci_fix_kind)` is unique; the write that makes
  one checks too. A batch stored before the column has none, which the index holds to nothing. A resolve
  step still waits while a CI fix is unfinished.
- **The batch's kept worktree holds the branch.** Just before the session is made, 10db detaches that
  worktree's HEAD at its commit, writing no file (`delivery/kept-worktree-branch.ts`), so what is
  uncommitted, untracked or ignored there stays where it is.
- **Saying so.** An Activity notice names the folder, says it was detached and how it goes back: 10db does
  it at the next catch-up, or the builder switches it to the branch. It is posted at the release rather than
  put in the tasks' "a session is resolving it" notice, which the resolved conflict replaces while the
  worktree is still detached.
- **Taking it back.** The next catch-up that finds the worktree detached, at a commit the branch holds, and
  no fix working, puts it back on the branch as `git switch` does, writing over no uncommitted, untracked or
  git-ignored file. A worktree on another branch, mid-rebase, at a commit the branch lacks, or holding a
  file the switch would write is left as it is with a card, and is no longer replaced.
- **Providers.** The same on a Claude plan, Claude through Bedrock or an API key, and a ChatGPT/Codex plan.

## Why

Both cases raised the conflict card with nothing tried, and a card is meant for a resolve step that failed. A
CI fix that wrote nothing, then `main` moving, is an ordinary run of events. A worktree is kept for files
such as a hand-made `.env`, which detaching leaves where they are.

Turned down: running the session in the kept worktree (retiring it would remove the kept files); a second
worktree on the branch with `--force` (the kept one's index goes stale); recording the release in a setting
(a detached HEAD the branch holds says it, and survives a restart).

The cost: the kept worktree stays detached from the session until the next catch-up, which may never come.
