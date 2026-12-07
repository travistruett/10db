# Sandboxed commands skip pnpm's install before a script

- **Date:** 2026-12-07

## Decision

Every lane and gate command runs with `pnpm_config_verify_deps_before_run=false` (`packageCacheEnv`,
`apps/daemon/src/sandbox/package-cache.ts`). pnpm then starts `pnpm run` and `pnpm exec` without first
checking `node_modules` against the lockfile and installing. The sandbox's write set does not change: pnpm's
lock directories in `/tmp` stay open only to 10db's own package install
(`apps/daemon/src/delivery/worktree-dependencies.ts`), which remains the one thing that changes a copy's
`node_modules`.

## Why

In pnpm 12 the `verifyDepsBeforeRun` setting defaults to `install`: before a script, pnpm compares
`node_modules/.pnpm-workspace-state-v1.json` with the workspace and installs when it judges them out of step.
That install takes locks in `/tmp/pnpm-verify-deps-install-locks-<uid>` and
`/tmp/pnpm-store-operation-locks-<uid>`, which no lane or gate may write, so it failed with
`ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK` and the command went on against the tree it had.

It failed on nearly every gate because of version skew, not a stale tree. The daemon installs a copy with the
pnpm on the login PATH (12.9.1 on the builder's Mac), and the gate runs the pnpm the project pins through mise
(12.16.1). The older pnpm writes a state file without the fields the newer one validates, so the newer one
always asked for an install. Reproduced outside 10db: install with 12.9.1, then `pnpm exec` with 12.16.1 under
a profile that denies those directories prints the same error; with the setting, it prints nothing.

The gate logs held the error in 1,371 of 3,604 runs: 1,349 of 10db's own, 15 of Ampsio's and 6 in 10db's
main checkout. Where the tree was whole it was noise in every step. Where a package was really missing the
install could not have repaired it, and the lock error hid the true failure.

Turned down:

- **Opening the lock directories to every gate and lane.** The install would then run inside the sandbox with
  the run's empty store and the project's hosts, write `node_modules` from lane-edited manifests with install
  scripts and the pnpmfile on, and leave links in a directory every later pnpm follows. That is what the
  package-install run exists to contain.
- **Installing with the exact pinned pnpm.** It removes this trigger and no other: a lane that edits a
  manifest, or the next change to pnpm's state file, brings the install back.
- **Retrying a failed gate.** The failure is the same on every run.

The setting was checked on pnpm 12.9.1 and 12.16.1; pnpm 10.25.0 runs unchanged with it set. It applies on
every provider, since Claude and Codex lanes and the gate share `prepareCommandEnv`. A pnpm that runs inside a
container a gate starts is not under the sandbox and keeps the project's own setting.
