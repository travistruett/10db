# Signing and notarizing 10db

macOS trusts an app by its signature. 10db signs with two Developer ID certificates of one Apple team:

| Build               | Workflow                                | Certificate in             | Notarized | Who starts it                   |
| ------------------- | --------------------------------------- | -------------------------- | --------- | ------------------------------- |
| a release, tag `v*` | `.github/workflows/release.yml`         | environment `release`      | yes       | Travis approves every run       |
| a commit of `main`  | `.github/workflows/release-dry-run.yml` | environment `main-signing` | no        | every push to `main`, by itself |

A download needs notarization, or Gatekeeper refuses it. A build of `main` is installed by `make install-app` and
the self-update, which set no quarantine, so its signature is enough: it lets macOS keep the permissions and
Keychain access given to 10db from one build to the next. Until `main-signing` holds a certificate, the builds of
`main` stay unsigned and the run says so in a warning.

Each workflow builds and signs in two jobs:

1. `build` runs `scripts/release/build-macos.sh`: Tauri builds an unsigned DMG. This runs the build scripts of
   every dependency, so the job sees no secret. It signs a copy ad hoc and starts its Node runtime, so a build
   that would crash under the hardened runtime fails here.
2. `sign` runs `scripts/release/sign-macos.sh` on that DMG. It holds the secrets, so it installs nothing and runs
   nothing from the app (`tests/repo/src/ci.test.ts` checks this). `sign-app.sh` signs from the inside out: the
   native modules, the Node runtime with `entitlements/node.plist`, the other executables, then the bundle with
   `entitlements/desktop.plist` (both in `apps/desktop/src-tauri`). A release's app and DMG are then notarized,
   stapled and checked by Gatekeeper.

In `release.yml` two more follow. `check` starts the signed app's runtime, which is code from the build, in a job
with no secrets. `publish` runs only for a pushed tag.

`sign` runs on an Intel Mac, which GitHub has more free of; the other jobs need an arm64 one. GitHub cancels a job
that gets no macOS runner within 15 minutes. A build of `main` or a release is then tried up to three more
times by itself. A release whose `sign` is tried again waits for approval again.

An installed app that is signed takes only builds its own team signed (`install-app.sh`, step `verify-signature`).

## Set it up, or renew it

A certificate lasts **about a year**, so this comes back every year. 30 days before the certificate of `main`
expires, its workflow opens the issue "Renew the Apple signing certificates". Installed apps and published
releases keep working after a certificate expires; only new builds can't be signed. **Never revoke a certificate
to replace it**: macOS then refuses to open the apps it signed.

You need an Apple Developer Program membership, as the Account Holder, and `gh` signed in with admin rights.

1. **Ask for both certificates.** This makes a private key and a request for each, in
   `~/Library/Application Support/10db-signing/`:

   ```bash
   bash scripts/release/apple-certificate.sh request release
   ```

   ```bash
   bash scripts/release/apple-certificate.sh request main-signing
   ```

2. **Have Apple issue them.** At
   [developer.apple.com](https://developer.apple.com/account/resources/certificates/add) choose **Developer ID
   Application**, and the **G2 Sub-CA** if it asks, upload `10db-release.certSigningRequest` and download the certificate. Do
   the same with `10db-main-signing.certSigningRequest`.
3. **Store them.** Each command checks the certificate against its key, saves both in 1Password, stores them in
   the GitHub environment and deletes the local key. It needs 1Password's command line tool (`brew install
   1password-cli`, then Settings › Developer › Integrate with 1Password CLI):

   ```bash
   bash scripts/release/apple-certificate.sh store release <downloaded.cer>
   ```

   ```bash
   bash scripts/release/apple-certificate.sh store main-signing <downloaded.cer>
   ```

4. **App Store Connect API key, for notarization.** Once only: it does not expire. At appstoreconnect.apple.com,
   Users and Access › Integrations › App Store Connect API › **Team Keys** › +, with the **Developer** role. Note
   the Issuer ID and download `AuthKey_<key id>.p8`, which Apple serves once. This saves it in
   1Password and on GitHub:

   ```bash
   bash scripts/release/apple-certificate.sh store-api-key <AuthKey_XXXX.p8> <issuer id>
   ```

1Password holds a copy of all three, tagged `10db`, because GitHub never shows a secret again and Apple allows
only five certificates at a time. To store a certificate again, from any Mac, take its file from 1Password and
give it to the same command, which deletes the file afterwards:

```bash
op document get "<the document's title>" --out-file 10db-release.pem && bash scripts/release/apple-certificate.sh store release 10db-release.pem
```

| Secret                                                             | `release` | `main-signing` |
| ------------------------------------------------------------------ | --------- | -------------- |
| `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_TEAM_ID` | yes       | yes            |
| `APPLE_API_KEY`, `APPLE_API_ISSUER`, `APPLE_API_KEY_P8`            | yes       | no             |

No pull request workflow uses either environment, so a pull request never sees them.

## Check it without releasing

```bash
gh workflow run release.yml --ref main
```

Approve the run when GitHub asks. It builds, signs and notarizes as a release does, keeps the result as the run's
`signed-dmg` artifact for 7 days, and publishes nothing. Download it on another Mac, open it, and drag 10db to
Applications: it should open without a warning.

Apple usually answers in minutes, but may hold a new team's first app for days. The log then ends with the
submission's id; Apple goes on with it. Once Apple accepts a first app, start the
run again: it submits anew.

## Check the hardened runtime locally

Without a certificate, sign a **copy** of any built app ad hoc (signing replaces its signature in place), then
start its runtime:

```bash
bash scripts/release/sign-app.sh path/to/copy/10db.app - && bash scripts/release/check-launch.sh path/to/copy/10db.app
```
