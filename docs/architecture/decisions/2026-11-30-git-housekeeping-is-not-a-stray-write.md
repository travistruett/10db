# Git's own housekeeping is not a stray write, and a guardrail change has one card

- **Date:** 2026-11-30

## Decision

- **Git's upkeep in a checkout's own `.git/` raises no stray-write card.** `git/git-housekeeping.ts` lists the
  paths git writes for itself (`info/refs`, `packed-refs`, `objects/info/packs`, `objects/info/commit-graph`,
  `objects/pack/**`, `logs/**`, `index`, `FETCH_HEAD`, `ORIG_HEAD`), each with the git behaviour that writes it, as exact
  case-sensitive paths. The watcher's `isSensitivePath` carves them out of the sensitive directory test only, so
  the `.env*` test still applies. `hooks/`, `config`, `config.worktree`, `info/exclude`, `info/attributes`, any
  other `info/` file and anything inside `info/refs/` stay sensitive. The list was checked against what Apple Git
  2.50 writes in a temp repository under `git gc` and `git update-server-info`. Lock files are not listed:
  they are gone by the step's end.
- **A stray-write card names the file and the risk.** Its title is "A file changed that no task was working on:
  <path>". Its body says what the file is for, what probably wrote it and when, and the risk. The recommended
  answer is Dismiss, which trusts nothing. Trust This Version is offered only for content that holds still: a path
  whose stamp changed three times within ten minutes gets Dismiss only. The rule covers Trust This Version alone;
  the guardrail cards (Keep and Revert, with the diff) and the foreign-claim card (Keep It) are unchanged.
- **A guardrail change has one card where a hold card exists.** The skipped card of a run leaves off a guardrail
  path only while the held pull request's card (Merge, Close) is open for the run's pull request; that card is the
  approval and closes when the pull request merges or closes. With no open hold card (a local copy, a failed run, a
  pull request not read yet) every config path stays listed, and a hold card raised later does not rewrite the
  skipped card. The config no hold covers (`.vscode/`, `.idea/`, mise config, `.tool-versions`, a case variant of a
  guarded path) stays on the skipped card until dismissed. The guardrail list is not widened: it would hold every
  tool-version bump.

## Known and unchanged

- A submodule's or linked worktree's git directory under `.git/modules/` and `.git/worktrees/` is not on the
  sensitive list, apart from `config.worktree`, so a write to a hook there raises no card. This change neither
  adds to nor removes from that, and its carve-out is for the checkout's own `.git/` only.
- The sensitive and guardrail path checks compare case-sensitively. This change does not alter that.

## Why

A `git gc` in the main checkout raised a HIGH card for `.git/info/refs`, which every repack rewrites, with an answer
(Trust This Version) that cannot hold for it, and a title ("Write outside every claim") that told the builder
nothing. The carve-out is a short allowlist so the sensitive list keeps its meaning.
