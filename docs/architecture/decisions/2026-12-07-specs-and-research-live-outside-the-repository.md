# Specs and research live outside the repository

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-12-07-plans-live-outside-the-repository.md`

## Decision

- **Location.** Specs are kept at `~/Agents/notes/10db/specs/` and research at `~/Agents/notes/10db/research/`,
  next to the plans. `docs/superpowers/specs/` and `docs/architecture/research/` are gitignored and removed from
  `main`.
- **What outlives one is committed where it belongs:** the choice in a decision record, what the code does in the
  module's `AGENTS.md`, the design in `docs/architecture/`.
- **A citation is a path in a code span**, not a link, since the target is outside the checkout.
- **Scripts that write a research note** (`apps/daemon/scripts/lane-*.ts`, `live-acceptance.ts`) write to
  `~/Agents/notes/10db/research/`.
- **History.** The builder chose to purge plans, specs and research from git history, which the plans record
  turned down. That is a separate step, done with the builder present.

## Why

- The repository is public and these are working documents, not the product.
- The builder's call on 2026-12-07.
