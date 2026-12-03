# A finished task removes the compose projects its lanes started

- **Date:** 2026-12-02
- **Amends:** `decisions/2026-11-30-a-session-marks-its-shells-and-stops-its-containers.md`

## Decision

- **The session's end records the compose projects it found its own.** A container that the session-end rule
  judges the session's (started since the session began, tied to its temp dir or its own copy) and that
  carries the compose labels `com.docker.compose.project` and `com.docker.compose.project.working_dir`
  gives one stack: the project name, the folder, and the engine socket it was listed on. Only a folder in
  the session's temp dir, or in its own copy's checkout, counts; a compose file in a folder others share
  (Your folder) is never recorded, since it may be the builder's own stack. `LaneSessionInput.onComposeStacks`
  tells the runner at each turn's and the session's end, and the runner adds the stacks to the run's record
  (app setting `compose_stacks.<workstreamId>`). Claude and Codex lanes share `LaneSession`, so both record
  the same way.
- **A finished batch's stacks are removed.** When a batch is SHIPPED, CLOSED or ABANDONED, `retireWorktree`
  (and `afterEnd` for a batch with no worktree) first removes each stack recorded for the batch's runs,
  through the engine's socket (`node:http`, no docker CLI): the containers of the project whose compose
  folder is the recorded one (removed with their anonymous volumes), then the project's networks and named
  volumes found by the project label. Removal is logged. A project that also holds a container from another
  folder keeps its networks and volumes; only this folder's containers go. A stack that fails stays
  recorded and the batch gets one Activity line naming it; no Inbox card is raised.

## Why

The session-end rule stops a lane's containers but never removes them, and leaves a compose stack in the
task's copy running for later steps. Once the batch is over nothing uses them, and their volumes pile up.
The records come from the session-end rule's own tie, never from a name pattern, so a project the lane did
not start, the main stack (Your folder) and another open task's stack (another copy) are not named.
Matching the compose folder on removal keeps a stack from another folder under the same project name whole.

## What remains

- A stack that was up and down inside one turn, or that the agent stopped before a turn ended, is never
  listed as running, so it is not recorded. A container the session-end rule could not stop is not recorded.
- A stack started in a chat or Shape session is not tied to a task and is not recorded.
- A failed removal is tried again only when the batch is retired again (recovery does so while its
  worktree path is set).
