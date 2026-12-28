# A session's branch starts from the newest base on origin

- **Date:** 2026-12-28
- **Amends:** `decisions/2026-11-17-a-session-on-a-new-branch-is-the-same-conversation-in-its-own-worktree.md`, on where
  its worktree is cut

## Decision

A New Branch fetches the project's base branch and cuts the worktree at `origin/<base>` (`sessionBase`), not at the
checkout's `HEAD`. The checkout's `HEAD` is still the start in three cases: the project lands locally, origin or its
base branch is not there, or the checkout is on the base with commits origin lacks. A checkout on another branch
leaves that branch's commits behind. With origin out of reach the branch starts at the base as last fetched. The
notice in the thread and the agent's next message say which of these happened, with the counts and the age.

Your Checkout moves nothing: it fetches for at most ten seconds and, when the checkout's base is behind, the notice
says by how many commits and the agent is told to say so before its first edit.

## Why

A session built a whole pull request on a `main` that was 89 commits and four releases old, and nothing said so until
GitHub reported the conflict. Claude Code's own worktrees start from the remote's default branch. Turned down: asking
which to start from (a question with one good answer nearly always), and pulling the builder's checkout for them (it
is their folder).
