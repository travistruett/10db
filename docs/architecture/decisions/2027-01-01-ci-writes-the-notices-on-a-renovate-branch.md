# CI writes the notices file on a Renovate branch

- **Date:** 2027-01-01

## Decision

`.github/workflows/renovate-notices.yml` runs on every push to a `renovate/**` branch. When
`THIRD-PARTY-NOTICES.txt` was written for other dependencies than the lockfiles name, it runs
`scripts/notices.mjs` on Linux and the release bot commits the file to the branch. Three jobs split the work
by what each may do:

- `write` runs the branch's code and packages, with a read-only token and no install scripts.
- `ask` starts the same workflow on `main`. Its token can manage workflow runs, so it runs nothing from the branch.
- `commit`, that second run, holds the release bot's token. It checks nothing out and installs nothing. It
  takes the branch and commit from GitHub's record of the first run, and GitHub refuses the commit when the
  branch has moved since.

`renovate.json` names the bot in `gitIgnoredAuthors`, so Renovate goes on rebasing and updating the branch.
When it does, it drops the bot's commit, and the new push gets another.

## Why

The monthly lock file pull request (#2010) was red for 16 hours on the drift check alone, until someone ran
the script on a Mac. The maintainer works mostly from a phone.

The script was thought to need a Mac. It reads the packages of an Apple Silicon Mac, which pnpm installs on
any system with `--os=darwin --cpu=arm64`, and asks cargo for that Mac's crates by name. On GitHub's Ubuntu
runner it wrote #2010's file byte for byte as the Mac had.

Turned down:

- **A commit with `GITHUB_TOKEN`:** it starts no workflow, so the required checks would never report on it.
- **Letting `renovate/*` branches use the `release-bot` environment:** the bot's key would then be beside
  packages nobody has reviewed.
- **Starting on `workflow_run`:** the script would run in `main`'s context, where a bad package could write to
  the caches `main`'s builds restore.
- **Dropping the check on Renovate's pull requests:** a release would ship without the licenses of its new packages.
- **A macOS runner:** not needed.

If the commit fails, the pull request stays red on `gate-static` as before, and the script can be run by hand.
