# An imported task is named in 80 characters

- **Date:** 2026-12-11
- **Amends:** [A task has one name, its title](2026-11-22-a-task-has-one-name-its-title.md), for a Plan's import only.

## Decision

An import cuts a bundle task's title over 80 characters at a word, and the whole title opens the task's
description. A shorter title is kept as written. `title` keeps its 200-character limit everywhere else.

A Plan imported with a long title gets the shorter name on its next import: a pending proposal is replaced, and a
converted task that has not started gets a proposed change.

## Why

A bundle made from plan text can name a task by a whole sentence, which a Board card and a pull request list can't
carry. Cutting in 10db covers every bundle script, and refusing the bundle would stop an import over a name.
