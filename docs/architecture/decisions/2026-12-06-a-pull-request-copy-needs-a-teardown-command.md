# A pull-request batch is a separate copy only in a project with a Teardown Command

- **Date:** 2026-12-06
- **Amends:** `decisions/2026-12-06-a-pull-request-batchs-worktree-is-a-separate-copy.md`

## Decision

`insertBatch` writes a `pull_request_copies` row only for a worktree batch of a `pull_request` project whose
`copyTeardownCommand` is set. A project without one gets no row, so its worktree batches have no copy id, carry
no `TENDB_COPY_ID` or `TENDB_COPY_NAME`, and the judge and precedents treat them as before: not a copy. The same
for Claude and Codex lanes and every account kind.

Alongside:

- **The teardown commit is kept reachable** by the copy's teardown ref (`keepTeardownRef`), as a local copy's is,
  and dropped when the copy retires: a CI fix's commit is the pull request's head, which a squash merge and a
  deleted branch leave to gc.
- **Remove worktree** on a kept pull-request copy runs its pinned teardown before the copy is marked retired
  (`finishCopyRetirement`), since a catch-up may have made its databases again; a failed one keeps it live with
  the teardown card.
- **A copy with nothing to tear down** whose worktree's removal fails is logged, not carded as a teardown.
- **Approving a skip** scopes its precedent to copies by the runner's test (`copyIdForBatch`), so a pull-request
  copy's precedent is copy-scoped, as the runner's `inCopy` reads it.

## Why

A copy id tells the judge that the project's commands act on the copy's own databases and offers copy-scoped
precedents (`trust/policy.ts`, `inCopy`). Projects such as 10db and orgtools deliver by pull request, set no
Teardown Command, and run commands that ignore `TENDB_COPY_ID`, so a copy id there would have let the judge allow
resetting the builder's dev database as the copy's own. A Teardown Command is the project saying its commands make
and drop a copy's own databases, which is what the copy id promises; local copies are opted in the same way, by
turning copies on.
