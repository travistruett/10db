# Answer fields nobody reads are removed, so the protocol is bumped to 22

- **Date:** 2026-12-25

## Decision

`PROTOCOL_VERSION` goes from 21 to 22. The daemon stops sending answer fields that no client reads: an
opened app's `notesTo`; `ChatWork.base`, and `base` and `worktree` on `ChatWorkStateDto`; `tasksRan`, a
QA step's project, goal and time added, a hazard assessment's commit, a task's `rigorReason`, a
shipping partner's id, a research run's `searchMode` and the Linear key owner's name; the update
switches' `isDefault`, the skill's `installedPath`, the system check's login source and verified
versions; a pasted picture's `taskId`, `messageId`, `sha256`, `inlineSent` and `createdAt`; and a task
attachment's sha256 and `createdAt`.

The stored rows and columns stay. A pasted picture keeps its `id`, `name`, `mediaType` and `size`; a
task attachment keeps its `size` and `description`, since the agent skill prints them.

## Why

`packages/contracts/AGENTS.md` makes removing a field a protocol change: a window built against 21
could refuse an answer that lacks one, so the handshake asks for the matching build instead.
