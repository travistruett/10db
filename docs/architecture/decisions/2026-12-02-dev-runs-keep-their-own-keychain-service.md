# Dev runs keep their own Keychain service, and only the installed app tidies the real one

- **Date:** 2026-12-02

## Decision

- 10db keeps its secrets in the login Keychain under one of two services, named only in
  `apps/daemon/src/environment/keychain-service.ts`: `10db` (`KeychainService.Release`) for the installed app and
  `10db-dev` (`KeychainService.Dev`) for every other daemon: a run from source (`pnpm dev`), e2e, live tests, the
  bundle test, and a bundle on a data dir other than the default.
- A daemon gets `10db` only when it is bundled (it has `build-info.json`) and its data dir resolves to the default
  (`~/Library/Application Support/10db`). No environment variable selects `10db`. A custom `TENDB_DATA_DIR`, even for
  a bundle, gets `10db-dev`, so its keys are entered again there.
- Every item 10db writes carries a label naming what it is (`10db: Claude account "<name>"`,
  `10db: Slack bot (<workspace>)`, `10db: Artificial Analysis API key`, …) and the comment "Managed by 10db; remove
  it in 10db Settings." Lookups stay on service and account, so nothing migrates.
- At start, only a daemon on `10db` lists the service's items (`security dump-keychain`, no secret read), relabels
  items whose label differs, and names leftovers: an `account:*` item with no account row or an archived one, and a
  `slack-bot:<team>` item of a workspace that is not signed in (only when Slack is on). Leftovers get the label
  `10db: leftover (<account>)` and are reported once, in one Activity line naming each item's account and label. They
  are never deleted: removing them is the builder's choice, in Settings, in a later change.
- Archiving an account removes its Keychain item, after the row is archived.
- `tests/repo/src/benchmarks-off.test.ts` checks that only `keychain-service.ts` names `KeychainService.Release`, and
  that no daemon source, test or script names `generic-password -s 10db` with nothing after it.

## Why

- A dev run wrote `slack-bot:T0FAKEACME` and `slack-bot:T0FAKEGLBX` into the builder's real `10db` service on
  2026-11-23: every daemon shared the one service, so a fake run could read or overwrite a real secret. Choosing the
  service from what the daemon is (a bundle on the app's data dir) rather than from a variable means no script can
  reach the real items by setting or forgetting one.
- The tidy pass is not run on `10db-dev`: many dev data dirs share it, each with its own accounts, so any one of them
  would call the others' items leftovers. `10db-dev` items are all written with a label already, so none needs one.
- Leftovers are reported, not deleted: an item 10db cannot place may still be something the builder wants, and
  deleting data the builder did not ask to delete is a hard limit.
- Turned down: an env var such as `TENDB_KEYCHAIN_SERVICE` (a forgotten or copied variable reaches the real items);
  the release service for every bundle (the bundle test and a second install on another data dir would share the
  builder's secrets).
- Not verified in a lane, which cannot run `/usr/bin/security`: that `add-generic-password -U -l … -j …` relabels an
  existing item, that `security -i` takes a quoted label with a space, an apostrophe or non-ASCII text, and the exact
  `dump-keychain` attribute format. A follow-up runs these on a real Mac before the release that carries this change.
