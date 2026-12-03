# A Commit Directly project may default to separate copies, and a copy's teardown command is optional

- **Date:** 2026-12-02

## Decision

- A project that delivers locally may set `workspaceMode: worktree` when `localCopies` is on and it has a gate
  command. Placement (`placementFor`, `proposePlacement`, Shape's draft place) treats it as it treats a pull
  request project: the default, the isolate list and the kinds that ask for their own copy.
- A write that leaves a local project defaulting to copies without a gate command or with `localCopies` off
  returns the default to Your Folder in that write. It resets only a default that has become invalid: a change
  to pull requests keeps one, and a default the patch names that is valid wins. A patch naming a copy default
  the project cannot hold is refused with a sentence naming what is missing. Returning the default moves no
  existing task.
- `copyTeardownCommand` is optional wherever it was required (the `ProjectInput` refine, `updateProject`, the
  copy start checks, the settings form). The journal's column stays NOT NULL: a copy with no command pins
  `''`, which `runPinnedTeardown` already skips. No migration.

## Why

Copies are the safer place for a task's work, and a local project that already has a gate can make them, so
the project's default should be able to say so. A teardown command exists only for projects whose copies
start containers or databases; requiring one made copies unavailable to every project that has none, and an
empty pin costs nothing at retirement. A default that outlives its gate would start every new task on a copy
that cannot land, so it returns to the folder in the write that makes it invalid.
