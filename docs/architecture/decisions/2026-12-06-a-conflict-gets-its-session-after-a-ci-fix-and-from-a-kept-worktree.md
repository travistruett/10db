# A conflict gets its resolve session after a CI fix of its head, and from a kept worktree

- **Date:** 2026-12-06
- **Amends:** `decisions/2026-12-04-a-lane-resolves-a-pull-requests-conflict-before-any-card.md` (its two
  cases where no session was made)

## Decision

- **A CI fix of the same head.** One head takes one CI fix and one resolve step. `(ci_fix_of, ci_fix_head)`
  is indexed, not unique, and each write that makes a fix batch checks for its own kind. A resolve step
  still waits while a CI fix is unfinished.
- **The batch's kept worktree holds the branch.** Just before the session is made, 10db detaches that
  worktree's HEAD at its commit, writing no file (`delivery/kept-worktree-branch.ts`). Anything uncommitted
  or untracked there keeps the branch, and the conflict card names it.
- **Taking it back.** The next catch-up that finds the worktree detached, at a commit the branch holds, and
  no fix working, puts it back on the branch as `git switch` does, writing over no uncommitted or
  git-ignored file. A worktree on another branch, mid-rebase, or at a commit the branch lacks is left as it
  is with a card, and is no longer replaced.
- **Providers.** The same on a Claude plan, Claude through Bedrock or an API key, and a ChatGPT/Codex plan.

## Why

Both cases raised the conflict card with nothing tried, and a card is meant for a resolve step that failed. A
CI fix that wrote nothing, then `main` moving, is an ordinary run of events. A worktree is kept for files
such as a hand-made `.env`, which detaching leaves where they are.

Turned down: running the session in the kept worktree (retiring it would remove the kept files); a second
worktree on the branch with `--force` (the kept one's index goes stale); recording the release in a setting
(a detached HEAD the branch holds says it, and survives a restart).

The cost: the kept worktree stays detached from the session until the next catch-up, which may never come.
