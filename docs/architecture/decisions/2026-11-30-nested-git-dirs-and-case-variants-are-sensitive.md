# A submodule's or linked worktree's hooks, rules and config raise a card, whatever their case

- **Date:** 2026-11-30
- **Amends:** `decisions/2026-11-30-git-housekeeping-is-not-a-stray-write.md` (its "Known and unchanged")

## Decision

- **Every git directory in a checkout is judged alike.** The watcher's sensitive test (`gitDirPart`,
  `apps/daemon/src/watcher/git-dir-part.ts`) finds the part of a path inside each git directory it may lie in:
  the checkout's own `.git/<tail>`, a linked worktree's `.git/worktrees/<name>/<tail>`, and a submodule's
  `modules/<name>/<tail>` under either (`gitDirTails`, `apps/daemon/src/git/git-dirs.ts`). A tail of `config`
  or `config.worktree` is config, diffed key by key against an empty baseline when it is not `.git/config`; a
  tail of `hooks` or under `hooks/` is a hook; a tail of `info` or under `info/` is a local rule. Each raises a
  stray-write card at any depth.
- **Every split counts.** A submodule's name may hold `/`, so text alone cannot say where the name ends: every
  split is tried and any match is sensitive. A submodule's branch named `config`, `hooks/…` or `info/…` therefore
  cards on its reflog, and a submodule named `x/hooks` cards on every write in its git directory (`HEAD`
  included). A card is the safe error.
- **The nested housekeeping carve-out is narrow.** In a nested git directory only the upkeep files inside an
  `info` directory are carved out (`info/refs`, `objects/info/packs`, `objects/info/commit-graph`:
  `nestedGitHousekeepingAt` in `git/git-housekeeping.ts`), and only as exact, case-sensitive paths. The rest of
  the list (`logs/**`, `objects/pack/**`, `index` and the others) is not carved out there: matched at every split,
  a submodule named `a/logs` would hide its `info/exclude`. Those paths were not sensitive anyway, so nothing
  cards for them. The checkout's own `.git/` keeps `isGitHousekeeping` unchanged.
- **Case is folded on every platform.** The sensitive, config and guardrail tests compare the path in NFC and
  lowercase, as `trust/written-config.ts` does, so `.git/HOOKS/pre-commit`, `.Git/Config`, `.Claude/settings.json`
  and `.ENV` card as their lowercase forms do. APFS names one file by every case, and CI on Linux judges a path as
  a Mac does. The housekeeping carve-out stays exact, so `.git/INFO/refs` cards.
- **A sample hook is not a hook.** A `.sample` file directly in any `hooks/` directory, the checkout's own
  included, is not sensitive: git runs a hook only by its exact name. A submodule init writes about fourteen.

## Why

A hook planted in a submodule's git directory is a program git runs on the builder's machine, as the main
checkout's is, and the watcher dropped writes to it silently. A case variant of `.git/hooks/pre-commit` is the
same file on APFS and was not caught either.

The cost is a few cards on a submodule init (its config, `info/exclude`, and the `hooks` and `info` directories
as they appear) and an over-match on unusually named submodules and branches. A submodule arriving whole as one
event, and a worktree's `commondir` and `gitdir`, which point git elsewhere, are not covered here; the gate
sandbox closes the second. Folding case means a case variant gets the Trust card rather than the Keep/Revert
diff card, since `guardrailOf` still compares exactly when it picks the card.
