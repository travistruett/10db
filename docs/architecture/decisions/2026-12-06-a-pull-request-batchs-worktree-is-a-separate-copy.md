# A pull-request batch's worktree is a separate copy, with its own id, name and teardown

- **Date:** 2026-12-06

## Decision

Every worktree batch of a `pull_request` project gets a separate copy's identity, as a local copy has: a
`pull_request_copies` row (`store/pull-request-copies.ts`) written in the batch's own insert (`insertBatch`) with
`copyIdOf(batch id)`, a readable name taken under the same uniqueness as every live copy's, and the project's
`copyTeardownCommand` pinned at the start. That covers a task's batch, a CI fix batch and a conflict-resolve batch
alike, for Claude and Codex lanes, on every account kind: the env builders are shared.

- **Env.** `copyIdForBatch` reads the local journal, then this row, so the lanes, the pre-check and the gate,
  the install and generators, the worktree preview and the teardown carry `TENDB_COPY_ID` and `TENDB_COPY_NAME`.
- **Teardown.** The cut pins `teardown_sha` at the commit it made the copy at: origin's base, or the pull
  request's head a fix was cut at, so no teardown ref is kept. When the batch finishes (SHIPPED, CLOSED or ABANDONED), `retireCopy` runs the pinned teardown in
  a scratch worktree of that commit, then retires the worktree and sets `retired_at`. A failed
  teardown keeps the worktree with the teardown card and its Retry. The branch is left to the worktree's
  retirement and the pull request, never deleted by the copy.
- **A catch-up** that makes a shipped batch's worktree again sets the copy live again, so it is torn down again
  when that worktree goes.
- **Recovery** queues the retirement of every finished batch whose live copy has a teardown to run, as it does a
  local copy's; one with none is retired with its worktree in recovery's own step.
- **A CI fix or resolve batch** cut from the pull request's branch is a copy of its own, with its own id.
- **Your folder** (a shared batch) and a pass's batch get no row; a pass keeps its own copy facts.
- **Settings** show the Teardown Command under Pull Request delivery too.
- **Pictures** of a pull-request copy's work are still taken in the shared app: `copyOfTask` reads only the local
  journal, so the Copy App Command does not start a pull-request copy's app yet.

The row is not a `local_copies` journal: a batch is a local copy, landed into the builder's folder, exactly
when it has a journal row, and the landing, queue and pictures paths route on that.

## Why

`decisions/2026-11-24-a-commit-directly-project-may-use-separate-copies.md` and the workspace-modes spec left
`TENDB_COPY_ID` for pull-request copies out of scope, so a pull-request worktree ran with no copy id. A project
whose commands pick their stack by that id (Ampsio's `IN_COPY`, per-copy databases, compose project and app)
then ran its lint and tests against the builder's own stack from the worktree: the separate copy lost its
isolation. Giving the batch its own id makes those commands make their own databases, which the teardown then
drops.

Writing a `local_copies` row for these batches was turned down: every landing path (`isLocalCopy`) would treat
the pull request as a landing into the builder's folder. Deriving the id from the batch at each launch was
turned down too: the name must be stored to stay unique among live copies and stable across renames, and the
teardown needs its pinned command and commit.
