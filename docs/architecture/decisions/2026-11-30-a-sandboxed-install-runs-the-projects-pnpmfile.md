# A sandboxed install runs the project's pnpmfile

- **Date:** 2026-11-30
- **Supersedes:** the reasoning in `decisions/2026-10-28-worktree-dependency-install.md` that a worktree install runs no code from the repository

## Decision

An install in a copy or worktree drops `--ignore-pnpmfile` when, and only when, it runs under the kernel sandbox
(`GateRunner.sandboxed`); a runner with no sandbox, as in tests with fake sessions, still ignores the pnpmfile.
`--ignore-scripts` stays. A frozen install keeps pnpm's own check of the lockfile's `pnpmfileChecksum`, which
fails closed on a mismatch. An update install (`install_dependencies`) runs the pnpmfile under the same condition,
since the dependency tree depends on its hook. A failed copy install names the cause when its output says it (a
pnpmfile or lockfile settings mismatch, an uninstalled pinned pnpm), in words and without a command.

## Why

A project whose lockfile records a pnpmfile checksum can't be installed frozen while the pnpmfile is ignored, and
the hook shapes the dependency tree, so ignoring it gives a wrong tree. The install already runs in the gate's
sandbox, which is the containment for repository code (the gate runs the project's tests there), and 10db trusts
the developer and contains the agent. Turned down: a per-project setting (more surface for the same sandbox
guarantee) and ignoring the pnpmfile (breaks projects that use one).
