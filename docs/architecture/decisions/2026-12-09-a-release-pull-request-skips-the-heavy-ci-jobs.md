# A release pull request skips the steps of the heavy CI jobs

- **Date:** 2026-12-09

## Decision

The `release-scope` job of `ci.yml` runs `scripts/release-scope.mjs` on every pull request. It prints
`release_only=true` only when every file of the pull request is one release-please writes
(`CHANGELOG.md`, `.release-please-manifest.json`, `package.json`, `tauri.conf.json`, the Tauri crate's
`Cargo.toml` and `Cargo.lock`) and every changed line of the files other than the changelog is a version line. Anything else,
a failed lookup or another event is `false`, which runs everything.

On `true`, `gate-static`, each `gate-test` and `gate-e2e` shard skip all their steps, `desktop` is skipped
by its `if`, and `test-report` is skipped. The jobs still start, so every required check name reports
success. `cargo-deny` runs `cargo metadata --locked` first, which fails when a version bump left
`Cargo.lock` out of step with `Cargo.toml`. `policy`, `dependency-review`, `cargo-deny` and `pr-title`
run as before.

## Why

Release-please force-updates its pull request after every merge to main, so it ran the full workflow 39
times in two days, about a quarter of all pull request runs, over a diff that holds a changelog and version
fields.

The shards skip steps instead of the job because a matrix job skipped by its own `if` reports one check
named with the unexpanded `gate-test-${{ matrix.shard }}`, never `gate-test-1`, and the ruleset requires
each shard by name. The files and their patches decide, not the branch name, so a release pull request
that also carries code or a dependency change runs everything. The cost is a runner start (and the
Playwright image pull for e2e) per skipped job, and a few seconds of `release-scope` before the others.
