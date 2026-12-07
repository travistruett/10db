# A failed copy's containers are stopped until its work goes on

- **Date:** 2026-12-07
- **Amends:** `2026-12-02-a-finished-task-removes-the-compose-projects-its-lanes-started.md`

## Decision

When a copy's landing check fails or times out, 10db stops the running containers that belong to the copy
and records which it stopped. It starts exactly those again before the copy's work goes on. This applies to a
project with Docker on, and to the batch's own copy only: never Your folder, nor a Workbench pass.

- **Which containers:** a compose project whose folder is in the copy, a bind mount from the copy, or a
  compose project one of the batch's lanes recorded.
- **Stopped when:** a ship leaves the batch FAILED; a pull request's catch-up check fails (after the teardown
  of a copy made for that catch-up); and at start-up, for a FAILED copy still holding its worktree.
- **Started again when:** the batch ships or is retried; the catch-up runs its check; a FAILED batch reopens;
  the builder sends a fix with a note; and a retiring copy runs its teardown (stopped again after it). A
  started container's health check gets up to 60 seconds before the work goes on.
- Containers stay up while a fix task 10db files works in the copy: the batch is OPEN, not FAILED.

## Why

A stack a check brings up with `compose up` outlives the check, and a FAILED copy is kept for Retry, so one
ran for 30 hours with nothing using it. Running the copy's teardown, or removing the stack, would drop the
databases Retry needs, and the teardown is the builder's command for a copy that is over. Stopping frees the
memory, CPU and ports and loses nothing.

## What it does not cover

A `--rm` container is gone once stopped, so the check has to create it again. A stack started from a folder
outside the copy, with no mount from it and no lane record, is not matched. A Workbench pass's close check does
not go through the ship, so its stack is left. A pictures capture still running on the copy when it fails may
lose its app, or bring containers up again.
