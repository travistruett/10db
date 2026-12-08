# Onboarding reads the local base branch only for a project with no origin

- **Date:** 2026-12-08

## Decision

Notice reads a project's repository at `refs/remotes/origin/<base>`. Only when the project has no `origin` remote
does it read the local base branch instead. A project with an origin whose remote-tracking ref is missing ends its
run `failed` at Read with a sentence, and reads nothing from the folder.

## Why

A local-delivery project with no origin never has a remote-tracking ref, so a file committed in its folder would
never be read back and the run would never find its `10db.json`. With an origin, the folder's local branch can hold
commits the base does not, and every other reader of the project's files (`project-file/`, `trust/`) trusts only the
remote-tracking ref. Reading the local branch there would let an unpushed or agent-written commit shape what 10db
drafts and later runs. Falling back for every missing ref was turned down for that reason.
