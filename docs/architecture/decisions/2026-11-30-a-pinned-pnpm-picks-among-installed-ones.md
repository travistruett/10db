# A project's pnpm pin picks among the pnpms the builder has installed

- **Date:** 2026-11-30
- **Amends:** `decisions/2026-10-28-worktree-dependency-install.md` (the repository does not choose the program)

## Decision

The program a copy's install or generator runs is still a pnpm the daemon found itself, outside every checkout
and passing the same trust checks, and the repository still cannot download or switch one (`packageManager`
and corepack stay off). What changed: a project whose `package.json` at the base's commit pins
`packageManager: pnpm@X.Y.Z` makes the daemon prefer, among the pnpms the builder installed with mise, the
exact pin, else the newest of its major, when the pnpm found has another major. With none installed the pnpm
found runs and a failed install says which pnpm the project pins. Templates carry their pnpm major in their
name, and a sweep for one major leaves the others' alone, so projects on different majors keep their templates.

## Why

The lockfile format follows the pnpm major, so a project pinning pnpm 10 failed to install under the Mac's pnpm 12.
The pin is a string of digits and dots read from a committed file, and it only selects between programs the
builder already installed, so the repository gains no way to run its own code.
