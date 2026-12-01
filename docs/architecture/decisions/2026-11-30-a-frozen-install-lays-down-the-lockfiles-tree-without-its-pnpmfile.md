# A frozen install lays down the lockfile's tree without running its pnpmfile

- **Date:** 2026-11-30
- **Amends:** `decisions/2026-10-28-worktree-dependency-install.md` (the pnpmfile stays off)

## Decision

A frozen install in a copy or worktree still never runs the project's pnpmfile (`--ignore-pnpmfile`) or install
scripts. The daemon (`withoutPnpmfileChecksum`) leaves the lockfile's `pnpmfileChecksum` line out of the file for
the run and writes the committed bytes back in a `finally`, whatever the run did (a stop or a timeout included);
a backup in the daemon's data dir lets the next refresh repair a lockfile a killed daemon left, only when the lockfile is
exactly the backup minus that line. A lockfile that is a link is left alone. An update install is unchanged. A
failed copy install names its cause when the output says it, in words and without a command.

## Why

pnpm compares the checksum the lockfile recorded with the pnpmfile it was given, so a project with a pnpmfile
could not install frozen while the file was ignored. A frozen install lays down exactly what the lockfile
records, including what the hook rewrote: installing orgtools' `main` this way gave the same tree (its
typescript-eslint packages resolve `typescript` to `@typescript/typescript6`, as the lockfile says), and the
lockfile differed only by that line. Running the pnpmfile instead would run repository code with the shared pnpm
store-lock directory writable (`sandbox/pnpm-lock-dir.ts`), which only a run with no repository code may ask for.
The restore lives in the daemon, not in the shell, because a killed shell skips its trap.

Known cost: the install's workspace state (`node_modules/.pnpm-workspace-state-v1.json`) records no pnpmfile, so
pnpm 10.25.0's `verify-deps-before-run` can ask for an install at a lane's first `pnpm run`; that setting is
off by default in pnpm 10 and a lane has the `install_dependencies` tool.
