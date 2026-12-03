# An install runs on the node the project pins, and pnpm's lock directory is counted

- **Date:** 2026-12-03
- **Amends:** `decisions/2026-11-30-a-pinned-pnpm-picks-among-installed-ones.md` (the same idea, for node)
- **Builds on:** `decisions/2026-10-28-sandbox-toolchain-reads.md` (a lane's `mise.toml` stays untrusted)

## Decision

A worktree install runs the pnpm the daemon found, on the node the daemon picked.

- **The pin** is read from the base's commit, never a copy's tree: `mise.toml`, `.mise.toml`,
  `.config/mise.toml`, `.tool-versions`, `.node-version`, `.nvmrc`, then `engines.node` in `package.json`, the
  package's folder before the repository root (`readNodePin`). A spec nobody can decide (`lts`, `latest`) pins
  nothing. A range is read by `nodeSatisfies`, a small subset of semver (exact, prefix, x-range, `>=` `>` `<`
  `<=`, `^`, `~`, space for and, `||`), since no semver package is a dependency; a spec it can't read pins nothing,
  and pnpm's own engine check stays the judge.
- **The choice** (`chooseNode`, `resolveNode`): the newest node mise installed that is in the pin, found in
  mise's data folder by the daemon (outside every checkout, a real program, never a shim); else the PATH's node
  when it is in the pin; else the install does not run. The chosen folder leads the install command's PATH
  (`installCommand`'s `nodeBinDir`).
- **A pinned node that is not installed** fails the install with exit 127 and 0 installs, naming the version, the
  file that pins it and `mise install node@X`; the card says to install it and press Try Again. A template clone
  runs no program and never looks for a node.
- **pnpm's store lock directory** (`/tmp/pnpm-store-operation-locks-<uid>`) is counted per path
  (`acquirePnpmLockDir`, `releasePnpmLockDir`): the first package-install run sweeps and opens it, the last one out
  sweeps it. Installs overlap (a cut sits outside the gate slots), and each used to sweep it at its start and end,
  taking it from under a running pnpm.

## Why

A lane's sandbox reads the builder's global mise tool versions (`node = "24"`) and the login PATH's node, so a
project pinning 26.13.0 failed `ERR_PNPM_UNSUPPORTED_ENGINE`. The lane's own `mise.toml` is not read, and must
not be: it is lane-writable and can carry `[env]` and hooks. The pin is a string read from a committed file and
only selects among nodes the builder installed, as the pnpm pin does, so the repository gains no way to run its
own code.

## Tests

`node-binary.test.ts` covers the pin parser and the choice of node, both pure rule tables. The two cases in
`worktree-dependencies.test.ts` run the real install pipeline with and without the pinned node installed, which
is the regression that sent a lane's install down the wrong node.

## Not done

10db installing the pinned node itself; the pinned node for gate commands other than an install; generators
(`generateCommand`) still run on the PATH's node.
