# A copy warns about unbuilt packages only when one does not work

- **Date:** 2026-12-03
- **Amends:** `2026-11-03-a-copy-another-pnpm-installed-starts-over.md` (the `install-scripts-skipped` notice it describes named every allowed package with an install script)

## Decision

- **A package that came with its program is not unbuilt.** `unbuiltAllowedPackages` (`delivery/worktree-scripts.ts`)
  no longer names a package whose manifest lists `optionalDependencies` when pnpm linked at least one of them beside it
  in the virtual store. pnpm installs only the optional dependencies that fit the machine, so one being there means the
  program shipped as a platform package (esbuild's `@esbuild/darwin-arm64`, workerd's
  `@cloudflare/workerd-darwin-arm64`), and the package's install script only checks it. Nothing runs to decide this: it
  is two file reads in the copy.
- **The notice says what fails.** It names the project's own `package.json` scripts that run an unusable package or one
  of its programs (`pnpm run test fails`), or says a build or test run that uses it will. It no longer explains install
  scripts, the seed, or what Your folder was doing, so one unfinished task there can't put a warning on every run.
- **One action.** `pnpm rebuild <names>` in the copy. The older second choice (give up the work and start again) is gone:
  a pnpm project's copy never gets a clone of Your folder's `node_modules`, so starting again changes nothing.

## Why

On 2026-12-03 every run's drawer said esbuild and workerd were not built in the copy. Checked by hand in a lane copy,
both worked: they ship their binaries as platform packages and their install scripts only verify. The warning was a
false alarm on every task, in words the builder can't act on.

## Not done

10db still asks the builder to run `pnpm rebuild` itself; having 10db run it in the copy, and say so, is the better
shape and is left to a follow-up.
