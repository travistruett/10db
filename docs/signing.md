# Signing and notarizing 10db

A release (`.github/workflows/release.yml`, on a `v*` tag) and the manual signing check
(`.github/workflows/signing-check.yml`) build the app with `scripts/release/build-macos.sh signed`:

1. Tauri builds `10db.app` unsigned.
2. `scripts/release/sign-app.sh` signs it from the inside out with the Developer ID certificate,
   under the hardened runtime: the native modules in `Contents/Resources`, then the Node runtime with
   `apps/desktop/src-tauri/entitlements/node.plist` (JIT, and loading the bundle's native modules), then
   the desktop binary, then the bundle. It then starts the Node runtime and loads every native module, so a
   build that would crash at launch fails here instead.
3. The app is notarized and stapled, put in a DMG, and the DMG is signed, notarized and stapled.
4. Gatekeeper (`spctl`) checks the DMG and the app inside it.

The builds of `main` that `make install-app` and the self-update install stay unsigned.

## One-time setup

You need an Apple Developer Program membership. Everything below is done once, and again only when
the certificate (5 years) or the API key is replaced.

1. **Developer ID Application certificate.** On a Mac, in Keychain Access, choose Certificate
   Assistant › Request a Certificate From a Certificate Authority, and save the request to disk. At
   developer.apple.com, Certificates › + › **Developer ID Application**, upload the request, download
   the certificate and open it so it lands in your login keychain beside its private key.
2. **Export it as a .p12.** In Keychain Access › My Certificates, right-click
   "Developer ID Application: <your name> (<team id>)" › Export, choose a strong password, and save
   `developer-id.p12`. Then copy it as base64:
   ```bash
   base64 -i developer-id.p12 | pbcopy
   ```
3. **App Store Connect API key, for notarization.** At appstoreconnect.apple.com, Users and Access ›
   Integrations › App Store Connect API › Team Keys › +, with the **Developer** role. Note the Key ID and
   the Issuer ID, and download `AuthKey_<key id>.p8` (it can be downloaded only once).
4. **Team ID.** developer.apple.com › Membership details.
5. **GitHub secrets.** In the repository's Settings › Environments, open (or create) the `release`
   environment, limit its deployment branches and tags to `main` and `v*`, and add:

   | Secret                       | Value                                       |
   | ---------------------------- | ------------------------------------------- |
   | `APPLE_CERTIFICATE`          | the base64 of `developer-id.p12` (step 2)   |
   | `APPLE_CERTIFICATE_PASSWORD` | the password you exported it with           |
   | `APPLE_API_KEY`              | the Key ID (step 3)                         |
   | `APPLE_API_ISSUER`           | the Issuer ID (step 3)                      |
   | `APPLE_API_KEY_P8`           | the whole contents of `AuthKey_<key id>.p8` |
   | `APPLE_TEAM_ID`              | the Team ID (step 4)                        |

   No pull request workflow uses the `release` environment, so a pull request never sees them.

6. **Keep a copy you can read back.** GitHub secrets can't be read, Apple serves the `.p8` only once, and
   the certificate's private key exists only in your keychain. Store `developer-id.p12`, its password and
   `AuthKey_<key id>.p8` in your password manager, then delete the local files (keep the certificate in
   your login keychain).

## Check it before the first release

Run the signing check on `main`:

```bash
gh workflow run signing-check.yml --ref main
gh run watch "$(gh run list --workflow signing-check.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
```

It takes about as long as a release build plus two notarizations (usually a few minutes each), and
uploads the signed DMG as the `signed-dmg` artifact. Download it on another Mac, open it, and drag 10db
to Applications: Gatekeeper should open it without a warning.

## Check the hardened runtime locally

Without a certificate, `sign-app.sh` can sign any built app ad hoc, which runs the same launch check:

```bash
bash scripts/release/sign-app.sh path/to/10db.app -
```

Work on a copy: signing replaces the app's signature in place.
