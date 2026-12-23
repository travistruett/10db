# 10db signs its builds in a job that installs nothing, and a signed app takes only builds its own team signed

- **Date:** 2026-12-22
- **Amends:** `decisions/2026-11-03-app-follows-main-by-itself.md` (what an installed app follows and accepts),
  `decisions/2026-10-29-install-app-from-main-ci-build.md` (the build it installs is unsigned)

## Decision

- **Building and signing are two jobs.** The build runs every dependency's scripts and sees no secret. The signing
  job holds the certificate, installs nothing and runs nothing from the app.
- **Two certificates of one Apple team.** Releases use the `release` environment, where Travis approves each run,
  and are notarized. Builds of `main` use `main-signing`, which asks nobody and holds no notarization key.
- **A signed app takes only builds signed by its own team**, by Apple's Developer ID chain and the team in the
  certificate, checked when the build is fetched and again before 10db quits. `make install-app REF=<branch>`,
  which the builder runs by hand, may still put an unsigned build over it.
- **An app installed from a release updates from the latest release**, never from `main`. The channel is written
  into the build by `release.yml` on a pushed tag; any other build follows `main`. Each release carries
  `release.json`, its tag and commit, so an app learns of it and fetches it with no `gh` and no account.
- **A swap macOS refuses waits for the builder.** The old app leaves Applications in one rename, so a refusal
  changes nothing. 10db then asks once, naming App Management, and tries no newer build until told to.

## Why

An unsigned build changes identity with every update, so macOS forgets the permissions and Keychain access given
to 10db, and Gatekeeper refuses it as a download.

One job that builds and signs would hand the certificate to every build script in the dependency tree. A release
that followed `main` would replace a notarized app with an unreleased build within minutes of being installed.

The checksum travels with the DMG, so whoever could replace one could replace both. The signature is the only
check that does not depend on GitHub.

Turned down: notarizing every build of `main` (Apple allows 75 a day, and a slow answer would hold every update),
one certificate for both (every push to `main` would then use the one that vouches for releases), and Tauri's
updater (it needs a signing key and an update server of its own, and knows nothing of the database backup, the
drain or the rollback), and asking GitHub's API for the latest release (without an account it allows 60 requests
an hour for everyone behind one address).
