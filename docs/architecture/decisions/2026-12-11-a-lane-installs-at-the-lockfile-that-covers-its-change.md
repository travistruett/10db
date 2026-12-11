# `install_dependencies` installs at the lockfile that covers each file the lane changed, not only at the root

- **Date:** 2026-12-11
- **Amends:** `2026-11-03-a-lane-installs-through-the-daemon.md` (one lockfile, at the copy's root; the install
  recorded as a cut's)

## Decision

- **Where it installs.** Each project file the lane changed since the batch's base (a `package.json`,
  `pnpm-workspace.yaml` or `pnpm-lock.yaml`, outside `node_modules`) picks the folder whose lockfile covers it
  (`lockfileOwner` in `delivery/dependency-change.ts`): the nearest folder above it holding a
  `pnpm-workspace.yaml`, when that folder also holds a `pnpm-lock.yaml` (the workspace's shared lockfile), else the
  nearest folder above it holding a `pnpm-lock.yaml`. The install runs once in each folder picked, in path order,
  as the earlier decision's install with `packageDir` set to that folder. With no project file changed, it
  installs every pnpm package of the copy, as before.
- **Never through a link.** A folder reached through a symbolic link anywhere on its path is never picked: a lane
  can point one out of its copy, and an install that starts over removes that folder's `node_modules`.
- **Uncovered files.** A changed project file no lockfile covers is named in the answer (`uncovered`). When no
  folder was picked at all, the tool answers `installed: false` naming those files and installs nothing; it never
  falls back to the root.
- **Stops at the first failure.** A folder whose install fails, or whose packages don't resolve afterwards, ends
  the call with that folder named. A folder installed before it keeps its rewritten lockfile for the lane to
  commit or call again.
- **What is recorded.** Only the root folder's install is recorded as a cut's (`recordInstall`), since the copy's
  gates compare against the root lockfile. A subfolder's install posts the unbuilt and repaired notices a root
  install would.

## Why

A project whose only lockfile is in a subfolder (Ampsio's `amps/frontend`, with its own workspace file) could not
change a dependency unattended: the tool installed at the root, found no lockfile there, and the lane, which can't
run pnpm in its sandbox, could only raise a card. pnpm's own rule for which lockfile governs a package is the
workspace's, else the package's own, so the tool follows it. Falling back to the root for an uncovered file would
install something unrelated to the change and answer success; naming the file lets the lane move the change or ask.
