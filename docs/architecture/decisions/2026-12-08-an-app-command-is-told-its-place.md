# An app command is told its place by `TENDB_PLACE`, not by whether a variable is set

- **Date:** 2026-12-08
- **Amends:** `decisions/2026-12-08-the-copy-id-is-unset-outside-a-copy.md`,
  `decisions/2026-12-07-one-app-command-per-intent-proven-in-a-copy.md`

## Decision

- Every command 10db runs for a project (gate, lane session, MCP server, start, sign-in, teardown) gets
  `TENDB_PLACE=folder` in the builder's folder and `TENDB_PLACE=copy` in a copy. `withCopyId` strips any
  inherited value and always sets it, so no command lacks it and none reads a stale one.
- `folder` means "not a copy": a worktree preview or a pass with no copy id is told `folder` too.
- `TENDB_COPY_ID` and `TENDB_COPY_NAME` stay as they are: set in a copy, unset outside one. They are the
  copy's id and name, for naming things, and a project branches on `TENDB_PLACE`.
- The folded command's wrapper (`IN_COPY` in `app-commands.ts`) still reads the copy id: stored commands carry
  its exact text and `unfoldCommand` parses it, and with the id unset outside a copy it is correct.
- A project that must also run under an older 10db treats an undefined `TENDB_PLACE` as "look at
  `TENDB_COPY_ID`".
- The env is the same whichever account runs the lane.

## Why

The 12-08 sign-in outage came from two parts of 10db and a project's Makefile reading "outside a copy" as an
empty, an unset and a defined variable. Unsetting the id fixed it, but the mode was still carried by whether a
variable is present, which each shell and make reads differently. A variable that always has one of two
values has no such reading. A test runs a Makefile, a `set -u` script and a `TENDB_PLACE` reader through real
`sh` and `make` on the env 10db builds for each place.
