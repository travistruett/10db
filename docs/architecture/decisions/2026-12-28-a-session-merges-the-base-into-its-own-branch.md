# A session merges the base into its own branch and resolves the conflicts

- **Date:** 2026-12-28

## Decision

A session in its own worktree has two more git tools, on every account kind:

- `update_branch` fetches the base and merges it into the branch the session's move made. A merge that settles by
  itself is committed. One that conflicts waits in the worktree the way git leaves it, with both sides in the files.
- `cancel_update` takes a waiting merge back: the branch and its files are as the update found them.

`commit_changes` finishes a waiting merge, whole: it takes no paths, and refuses while a conflicted file still
shows both sides, whatever its size, or lies exactly as the merge left it. The second is how a conflict with no
markers shows (a picture, a file one side deleted): the session edits it, deletes it, or names it in `keep` as right
as it stands, so no side is dropped in silence. Neither tool is judged, since both change only the session's own
branch and send nothing out.

- **Only its own branch.** The base branch, 10db's `10db/` branches, a branch the session switched to and the
  builder's checkout are refused.
- **A conflicting merge starts only from a branch with nothing uncommitted**, so calling it off loses nothing but the
  resolving. A merge `update_branch` did not start, even of the same commit, is never called off, committed or
  counted as the base: 10db notes the `MERGE_HEAD` git wrote for its own.
- **The title bar offers Resolve Conflicts** when the pull request conflicts, ahead of its checks, which GitHub does
  not run then. It sends the session a message as the builder. While the merge waits, Commit is off and reads
  "Merging main".
- **Changes counts the session's own work.** It is measured from the newest base commit the branch holds, or the
  commit being merged, not from where the branch was cut.

## Why

A session whose pull request conflicted could do nothing but hand the merge to a subagent or the builder, and the
window counted the base's 130,000 added lines as the session's while it was under way. Lanes already get this from
their delivery steps, and Claude Code merges with plain git.

Turned down: letting a session's shell run `git merge` (every other git write goes through the tools, which hold the
repository's lock and run no hooks or merge drivers), and 10db's own conflict step for lanes (it starts a separate
session, which knows none of the conversation).
