# Plans live outside the repository

- **Date:** 2026-12-07

## Decision

- **Location.** Implementation plans (a Feature plan's page, or a Core plan's index and task cards) are kept in
  the builder's notes at `~/Agents/notes/10db/plans/`.
- **Nothing commits a plan.** `docs/superpowers/plans/` is gitignored, and the plans already there are removed
  from `main`. Git history keeps them.
- **A brief names each plan file by its absolute path.** Implementers and reviewers read them from there.
- **What outlives a plan is committed where it belongs:**
  - the choice, in a decision record;
  - what the code does, in the module's `AGENTS.md`;
  - what a build measured, in its pull request.
- **Specs and decisions stay in the repository.**

## Why

- **The repository is public, and plans were its largest body of text:** 384 files and 8.5 MB, against
  2.4 MB of specs and 2.5 MB of decisions.
  - A plan is a working document for one build. Once the build lands it is stale, and code comments rarely
    cite one: eight references, against 79 to specs.
- **A gitignored folder inside the checkout doesn't work.** A fresh worktree made from `origin/main` would not
  have the plan, so its implementer could not read it. Hence a folder outside the repository, named by its full
  path.
- **Turned down:**
  - A private sibling repository for plans. It brings history and backup at the cost of a second repository for
    every agent to commit to and keep in step. A plan's history matters little once it has landed.
  - Rewriting `main`'s history to remove the old plans. That would need a force push of a public branch, and the
    files have been public since 2026-10-15.
