#!/usr/bin/env bash
# Builds the Apple Silicon DMG into dist/release/ and writes dist/release/SHA256SUMS.
#   signed    Tauri builds the app unsigned. sign-app.sh signs it from the inside out with the
#             Developer ID certificate, under the hardened runtime and with the Node runtime's
#             entitlements, and proves the daemon's runtime still starts. This script then
#             notarizes and staples the app, wraps it in a DMG, signs, notarizes and staples the
#             DMG, and checks both with Gatekeeper. Needs APPLE_CERTIFICATE (the .p12, base64),
#             APPLE_CERTIFICATE_PASSWORD, APPLE_API_KEY, APPLE_API_ISSUER, APPLE_API_KEY_PATH and
#             APPLE_TEAM_ID.
#   unsigned  No signing and no notarization, for dry runs. Gatekeeper rejects the result.
set -euo pipefail

usage() { echo "usage: build-macos.sh signed|unsigned" >&2; exit 2; }
fail() { echo "build-macos.sh: $*" >&2; exit 1; }

mode="${1:-}"
[ "$mode" = signed ] || [ "$mode" = unsigned ] || usage

if [ "$mode" = signed ]; then
  missing=0
  for name in APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_PATH APPLE_TEAM_ID; do
    if [ -z "${!name:-}" ]; then
      echo "build-macos.sh: $name is not set" >&2
      missing=1
    fi
  done
  [ "$missing" -eq 0 ] || exit 1
  [ -f "$APPLE_API_KEY_PATH" ] || fail "APPLE_API_KEY_PATH does not point to a file"
  grep -q 'BEGIN PRIVATE KEY' "$APPLE_API_KEY_PATH" || fail "APPLE_API_KEY_PATH does not hold a private key"
fi

[ "$(uname -s)-$(uname -m)" = Darwin-arm64 ] || fail "needs an Apple Silicon Mac, got $(uname -s)-$(uname -m)"

root="$(cd "$(dirname "$0")/../.." && pwd)"
target=aarch64-apple-darwin
bundle="$root/apps/desktop/src-tauri/target/$target/release/bundle"
out="$root/dist/release"
rm -rf "$bundle" "$out"
mkdir -p "$out"

# The catalogue the release starts from until its first fetch works. It is fetched outside resources/daemon/,
# which Tauri bundles, and named to the daemon's bundle step, which copies it in and otherwise removes any
# snapshot an earlier build left there. A failed fetch stops the build (set -e).
node "$root/scripts/release/fetch-catalogue.mjs" "$out/catalogue-snapshot.json"
export TENDB_RELEASE_CATALOGUE_SNAPSHOT="$out/catalogue-snapshot.json"

team_of() { codesign --display --verbose=4 "$1" 2>&1 | sed -n 's/^TeamIdentifier=//p'; }
json_field() { node -p "JSON.parse(require('node:fs').readFileSync(process.argv[1], 'utf8')).$2" "$1"; }

# Submits a file to Apple's notary service and waits; prints the log and fails unless it is accepted.
notarize() {
  local result status
  result="$(mktemp)"
  xcrun notarytool submit "$1" --key "$APPLE_API_KEY_PATH" --key-id "$APPLE_API_KEY" \
    --issuer "$APPLE_API_ISSUER" --wait --output-format json > "$result"
  status="$(json_field "$result" status)"
  if [ "$status" != Accepted ]; then
    xcrun notarytool log "$(json_field "$result" id)" --key "$APPLE_API_KEY_PATH" \
      --key-id "$APPLE_API_KEY" --issuer "$APPLE_API_ISSUER" >&2 || true
    fail "notarization of $(basename "$1") ended with status $status"
  fi
}

shopt -s nullglob
cleanup_keychain() { :; }
if [ "$mode" = signed ]; then
  # The certificate goes into a keychain of its own, added to the search list only while the
  # build runs, so codesign can find it without the login keychain.
  keychain="$(mktemp -d)/tendb-signing.keychain-db"
  keychain_password="$(uuidgen)"
  original_keychains=()
  while IFS= read -r line; do
    line="${line#"${line%%[![:space:]]*}"}"
    original_keychains+=("${line//\"/}")
  done < <(security list-keychains -d user)
  cleanup_keychain() {
    security list-keychains -d user -s "${original_keychains[@]}" || true
    security delete-keychain "$keychain" 2> /dev/null || true
  }
  trap cleanup_keychain EXIT
  security create-keychain -p "$keychain_password" "$keychain"
  security set-keychain-settings -lut 7200 "$keychain"
  security unlock-keychain -p "$keychain_password" "$keychain"
  certificate="$(dirname "$keychain")/certificate.p12"
  (umask 077 && printf '%s' "$APPLE_CERTIFICATE" | base64 --decode > "$certificate")
  security import "$certificate" -k "$keychain" -P "$APPLE_CERTIFICATE_PASSWORD" -T /usr/bin/codesign > /dev/null
  rm -f "$certificate"
  security set-key-partition-list -S apple-tool:,apple: -s -k "$keychain_password" "$keychain" > /dev/null
  security list-keychains -d user -s "$keychain" "${original_keychains[@]}"
  identity="$(security find-identity -v -p codesigning "$keychain" |
    sed -n "s/.*\"\(Developer ID Application: .*($APPLE_TEAM_ID)\)\".*/\1/p" | head -1)"
  [ -n "$identity" ] || fail "no Developer ID Application identity for team $APPLE_TEAM_ID in APPLE_CERTIFICATE"

  pnpm --filter @10db/desktop tauri build --target "$target" --bundles app --no-sign
  built=("$bundle"/macos/*.app)
  [ "${#built[@]}" -eq 1 ] || fail "expected one app in $bundle/macos, found ${#built[@]}"
  built_app="${built[0]}"
  bash "$root/scripts/release/sign-app.sh" "$built_app" "$identity"
  [ "$(team_of "$built_app")" = "$APPLE_TEAM_ID" ] || fail "the app is not signed by team $APPLE_TEAM_ID"

  # Notarize and staple the app itself, so it opens offline once copied out of the DMG.
  app_zip="$(dirname "$keychain")/$(basename "$built_app" .app).zip"
  ditto -c -k --keepParent "$built_app" "$app_zip"
  notarize "$app_zip"
  rm -f "$app_zip"
  xcrun stapler staple "$built_app"

  stage="$(dirname "$keychain")/dmg"
  mkdir -p "$stage"
  ditto "$built_app" "$stage/$(basename "$built_app")"
  ln -s /Applications "$stage/Applications"
  version="$(node -p "require(process.argv[1]).version" "$root/package.json")"
  dmg="$out/$(basename "$built_app" .app)_${version}_aarch64.dmg"
  hdiutil create -volname "$(basename "$built_app" .app)" -srcfolder "$stage" -fs HFS+ -format UDZO -ov "$dmg" > /dev/null
  codesign --force --timestamp --sign "$identity" "$dmg"
else
  pnpm --filter @10db/desktop tauri build --target "$target" --bundles dmg --no-sign
  dmgs=("$bundle"/dmg/*.dmg)
  [ "${#dmgs[@]}" -eq 1 ] || fail "expected one DMG in $bundle/dmg, found ${#dmgs[@]}"
  dmg="$out/$(basename "${dmgs[0]}")"
  cp "${dmgs[0]}" "$dmg"
fi

if [ "$mode" = signed ]; then
  codesign --verify --strict --verbose=2 "$dmg"
  [ "$(team_of "$dmg")" = "$APPLE_TEAM_ID" ] || fail "the DMG is not signed by team $APPLE_TEAM_ID"
  notarize "$dmg"
  xcrun stapler staple "$dmg"
  xcrun stapler validate "$dmg"
  spctl --assess --type open --context context:primary-signature --verbose=4 "$dmg"
fi

mount="$(mktemp -d)"
hdiutil attach -nobrowse -readonly -mountpoint "$mount" "$dmg" > /dev/null
trap 'hdiutil detach "$mount" -quiet || true; cleanup_keychain' EXIT
apps=("$mount"/*.app)
[ "${#apps[@]}" -eq 1 ] || fail "expected one app in the DMG, found ${#apps[@]}"
app="${apps[0]}"
[ -s "$app/Contents/Resources/THIRD-PARTY-NOTICES.txt" ] ||
  fail "the app has no third-party notices in Contents/Resources"
binaries=("$app"/Contents/MacOS/*)
[ "${#binaries[@]}" -gt 0 ] || fail "the app has no executables in Contents/MacOS"
for binary in "$app"/Contents/MacOS/*; do
  [ "$(lipo -archs "$binary")" = arm64 ] || fail "$(basename "$binary") is not arm64-only"
done
if [ "$mode" = signed ]; then
  codesign --verify --deep --strict --verbose=2 "$app"
  [ "$(team_of "$app")" = "$APPLE_TEAM_ID" ] || fail "the app is not signed by team $APPLE_TEAM_ID"
  xcrun stapler validate "$app"
  spctl --assess --type execute --verbose=4 "$app"
fi
hdiutil detach "$mount" -quiet
trap cleanup_keychain EXIT

(cd "$out" && shasum -a 256 -- *.dmg > SHA256SUMS)
echo "build-macos.sh: $mode build ready in dist/release/"
cat "$out/SHA256SUMS"
