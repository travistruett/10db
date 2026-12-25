# A project declares its generated paths and the command that rebuilds them

- **Date:** 2026-12-01
- **Amended by:** `decisions/2026-12-24-generated-files-are-kept-only-when-something-reads-them.md`, 10db has one generated directory of its own

## Decision

A project lists its generated paths (`generatedPaths`: files, or folders ending in `/`) and the command
that rebuilds them (`regenerateCommand`) in Settings > Checks, beside the gate. They are set together or
both empty.

- In every base merge (a task's gate, the merge step, a hazard merge, a pull request's catch-up, a pass's
  close) a conflict in a declared path takes the base's side, whatever its size. The other conflicts go on
  as before: with `leaveMarkers` they become markers for the merge step.
- After the session has resolved the sources, 10db runs `regenerateCommand` under the gate's sandbox in the
  batch's worktree and commits what changed inside the declared paths. Nothing it writes elsewhere is
  committed. A command that fails leaves the base's copy and raises the existing "couldn't regenerate"
  card.
- 10db's own two directories (`packages/contracts/generated/`, `packages/db/drizzle/`) work as before, by
  their packages' `generate` scripts, and pnpm is resolved only when one of them is present.
- A declared path that the command leaves as the base's copy is not a problem: the merged sources may
  legitimately give the base's output.
- A Commit Directly project's batch keeps merging the local base branch, not `origin/<base>`: a local copy
  lands only by fast-forward onto the local base, so the batch must hold its tip. Merging `origin/<base>`
  would leave a branch that landing refuses (`base_moved`).
- Nothing here depends on the account or provider: the command is the project's own shell text.

## Why

`mergeableText` refuses a file past `RESOLVABLE_BYTES`, so a 2 MB generated schema kept every other
conflict of its merge from reaching a merge step, and the run stopped as `base_not_merged`. Taking the
base's side and rebuilding is what 10db already does for its own directories; this lets any project say
which paths those are. The base's side is chosen, not the branch's, because the rebuild from the merged
sources replaces it either way and the base's copy is the one that merges cleanly into the base. A single
list and one command, not a command per path or a glob, keeps the setting small; inferring them from a
Makefile is left for later.
