# Answer fields nobody reads are removed, so the protocol is bumped to 22

- **Date:** 2026-12-25

## Decision

`PROTOCOL_VERSION` goes from 21 to 22. The daemon stops sending answer fields that no client reads: an
opened app's `notesTo`; a chat's work `base` and `worktree` in the archive preview; `tasksRan`, a QA
step's project, goal and time added, a hazard assessment's commit, a task's `rigorReason`, a shipping
partner's id, a research run's `searchMode` and the Linear key owner's name; the update switches'
`isDefault`, the skill's `installedPath`, the system check's login source and verified versions; and
what a task's pictures, attachments and message files said of their size, hashes, titles and owners.

The stored rows and columns stay. An attachment keeps its `size` and `description`: the agent skill
prints them.

## Why

`packages/contracts/AGENTS.md` makes removing a field a protocol change: a window built against 21
could refuse an answer that lacks one, so the handshake asks for the matching build instead.
