# 10db formats, lints and type-checks with Vite+, and its own lint rules are a named plugin

- **Date:** 2026-12-08

## Decision

- **One pass.** `vp check` (Vite+ 1.9.0: Oxfmt, Oxlint and tsrs) does format, lint, type-aware lint and type
  check over every tsconfig in one process. The root `lint` and `fmt` blocks of `vite.config.ts` are the whole
  configuration, with `typeAware` and `typeCheck` on. `pnpm lint` is `vp check --no-fmt`, `pnpm format:check`
  is `vp fmt --check`, and the pre-commit hook runs `vp fmt --check` and `vp lint` on the staged files.
- **`tsc` stays as the backstop.** `@typescript/native` (TypeScript 7) runs every tsconfig in turn with
  `--checkers 2` as `pnpm typecheck`, in CI's `gate-static` job. tsrs is a Rust port at a 7.1 beta, so a type
  error it misses is caught there; each such miss becomes a rule fix or a regression test. The TypeScript 6
  alias stays for the two settings-index scripts in `apps/desktop/scripts`.
- **Gone:** ESLint, typescript-eslint, `@eslint/*`, the jsx-a11y and react-hooks plugins (Oxlint has both
  natively), `eslint-config-prettier`, `globals`, Prettier, `eslint.config.js`, `prettier.config.js`,
  `.prettierignore`, `scripts/lint-workspaces.mjs` and `scripts/eslint-full-list-readers.mjs`.
- **Our rules are one plugin**, `tools/lint-plugin/`, one file per rule, each enabled once with its own
  `files`: `10db/no-harness-branch` (a table of areas and the advice for each), `10db/no-sync-tree-removal`,
  `10db/no-global-fetch`, `10db/git-env-in-tests`, `10db/mutation-returns-nothing` and `10db/narrow-db-reads`
  (its reader table moved in). They replace six `no-restricted-syntax` blocks that each repeated the others'
  options. The enum ban is deleted: `erasableSyntaxOnly` makes tsc and tsrs reject enums.
- **Decisions inside the move:**
  - `10db/mutation-returns-nothing` stays on the three shared-mutation files the old rule named, and now
    accepts `() => void refetch()`. Widening it to every mutation was tried and turned down: adding an
    account, opening a session and testing a copy rely on their mutation settling after the refetch.
  - `10db/no-harness-branch` flags `===`/`!==`, a string `case` and an `includes` argument that names a
    harness. A `case Provider.X` is the exhaustive switch its advice asks for, so it is not flagged.
  - `10db/no-global-fetch` is a rule of ours, not the native `no-restricted-globals`: that rule also reports
    `typeof fetch`, which `apps/daemon/src/outbound/AGENTS.md` allows as a type.
  - Vite and Vitest are not overridden to Vite+'s bundled copies. The README's override aliases `vite` to
    `@voidzero-dev/vite-plus-core`, which has no `vite` binary, and the desktop's `vite` scripts and the e2e
    config need it. 10db does not use `vp test` or `vp build`, so the two copies never meet.
  - The commit hook runs `vp lint`, which is type-aware (there is no flag to turn it off): about 1.4 CPU-s and
    0.5 GB for one daemon file, against 10 CPU-s and 1.4 GB for ESLint.
  - Oxfmt formats the repository once, in a commit of its own (48 files; the rest already matched).

## Why

`pnpm lint` and `pnpm typecheck` took 320 and 96 CPU-seconds and about 8 GB at peak on the builder's Mac,
beside the other lanes, several times per change. `vp check` over the whole repo is a few seconds and about 3
GB, and one commit's check of a single staged file fell from ESLint's 10 CPU-seconds to under two. The numbers
are in the pull request that made the move.

Oxlint, tsrs and Oxfmt are young. What they miss, CI's `tsc` job and review catch, and a miss that reaches
`main` is the signal to fix a rule. Vite+ moves all four tools together under one pin, so a bad release is one
revert. Turned down: keeping ESLint for the type-aware rules only (two linters, two type programs), and
keeping Prettier (one more Node process for a format Oxfmt matches in all but 60 files).
