# A frozen install lays down the lockfile's tree without running its pnpmfile

- **Date:** 2026-11-30
- **Amends:** `decisions/2026-10-28-worktree-dependency-install.md` (the pnpmfile stays off)

## Decision

A frozen install in a copy or worktree still never runs the project's pnpmfile (`--ignore-pnpmfile`) or install
scripts. For the run, the lockfile's `pnpmfileChecksum` line is left out of the file pnpm reads, and the
lockfile is put back byte for byte when the shell exits (an `EXIT` trap). An update install is unchanged. A
failed copy install names its cause when the output says it (a pnpm pin not installed, a pnpmfile or lockfile
settings mismatch), in words and without a command.

## Why

pnpm compares the checksum the lockfile recorded with the pnpmfile it was given, so a project with a pnpmfile
could not install frozen while the file was ignored. A frozen install lays down exactly what the lockfile
records, including what the hook rewrote: installing orgtools' `main` this way gave the same tree (its
typescript-eslint packages resolve `typescript` to `@typescript/typescript6`, as the lockfile says), and the
lockfile differed only by that line. Running the pnpmfile instead would run repository code with the shared pnpm
store-lock directory writable (`sandbox/pnpm-lock-dir.ts`), which only a run with no repository code may ask for.
