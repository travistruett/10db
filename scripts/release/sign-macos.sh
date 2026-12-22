#!/usr/bin/env bash
# Signs the app inside an unsigned DMG with the Developer ID certificate and writes the signed DMG and
# its SHA256SUMS to dist/release/.
#
#   sign-macos.sh <unsigned.dmg> notarize    for a release: the app and the DMG are notarized and stapled,
#                                            and Gatekeeper checks both, so a download opens with no warning
#   sign-macos.sh <unsigned.dmg> sign-only   for a build of main, which install-app.sh installs without
#                                            quarantine, so Gatekeeper never asks for the notarization
#
# Needs APPLE_CERTIFICATE (the .p12, base64), APPLE_CERTIFICATE_PASSWORD and APPLE_TEAM_ID, and to notarize
# APPLE_API_KEY, APPLE_API_ISSUER and APPLE_API_KEY_PATH.
#
# It holds the secrets, so it runs only macOS's own tools: no package manager, no dependency and
# nothing from inside the app. check-launch.sh starts the signed app afterwards, in a job with no secrets.
set -euo pipefail

fail() { echo "sign-macos.sh: $*" >&2; exit 1; }
usage() { echo "usage: sign-macos.sh <unsigned.dmg> notarize|sign-only" >&2; exit 2; }
[ "$#" -eq 2 ] || usage
unsigned="$1"
mode="$2"
needed=(APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_TEAM_ID)
case "$mode" in
  notarize) needed+=(APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_PATH) ;;
  sign-only) ;;
  *) usage ;;
esac
[ -f "$unsigned" ] || fail "no DMG at $unsigned"
missing=0
for name in "${needed[@]}"; do
  if [ -z "${!name:-}" ]; then
    echo "sign-macos.sh: $name is not set" >&2
    missing=1
  fi
done
[ "$missing" -eq 0 ] || exit 1
if [ "$mode" = notarize ]; then
  [ -f "$APPLE_API_KEY_PATH" ] || fail "APPLE_API_KEY_PATH does not point to a file"
  grep -q 'BEGIN PRIVATE KEY' "$APPLE_API_KEY_PATH" || fail "APPLE_API_KEY_PATH does not hold a private key"
fi

root="$(cd "$(dirname "$0")/../.." && pwd)"
out="$root/dist/release"
work="$(mktemp -d)"
keychain="$work/tendb-signing.keychain-db"
mount="$work/mount"
mounted=0
original_keychains=()
while IFS= read -r line; do
  line="${line#"${line%%[![:space:]]*}"}"
  original_keychains+=("${line//\"/}")
done < <(security list-keychains -d user)
cleanup() {
  if [ "$mounted" -eq 1 ]; then hdiutil detach "$mount" -quiet || true; fi
  security list-keychains -d user -s ${original_keychains[@]+"${original_keychains[@]}"} || true
  security delete-keychain "$keychain" 2> /dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT

team_of() { codesign --display --verbose=4 "$1" 2>&1 | sed -n 's/^TeamIdentifier=//p'; }
json_field() { plutil -extract "$2" raw -o - "$1"; }

# Submits a file to Apple's notary service and waits; prints the log and fails unless it is accepted. The
# submission's id is printed first: Apple goes on with it when this job runs out of time, and a new
# account's first one can take days.
notarize() {
  local submitted="$work/submitted.json" result="$work/result.json" id status
  local account=(--key "$APPLE_API_KEY_PATH" --key-id "$APPLE_API_KEY" --issuer "$APPLE_API_ISSUER")
  xcrun notarytool submit "$1" "${account[@]}" --output-format json > "$submitted"
  id="$(json_field "$submitted" id)"
  echo "sign-macos.sh: $(basename "$1") is with Apple's notary service as submission $id"
  xcrun notarytool wait "$id" "${account[@]}" --output-format json > "$result" || true
  status="$(json_field "$result" status 2> /dev/null || echo unknown)"
  if [ "$status" != Accepted ]; then
    xcrun notarytool log "$id" "${account[@]}" >&2 || true
    fail "notarization of $(basename "$1") ended with status $status"
  fi
}

# The certificate goes into a keychain of its own, added to the search list only while this runs, so
# codesign can find it without the login keychain.
keychain_password="$(uuidgen)"
security create-keychain -p "$keychain_password" "$keychain"
security set-keychain-settings -lut 7200 "$keychain"
security unlock-keychain -p "$keychain_password" "$keychain"
(umask 077 && printf '%s' "$APPLE_CERTIFICATE" | base64 --decode > "$work/certificate.p12")
security import "$work/certificate.p12" -k "$keychain" -P "$APPLE_CERTIFICATE_PASSWORD" -T /usr/bin/codesign > /dev/null
rm -f "$work/certificate.p12"
security set-key-partition-list -S apple-tool:,apple: -s -k "$keychain_password" "$keychain" > /dev/null
security list-keychains -d user -s "$keychain" ${original_keychains[@]+"${original_keychains[@]}"}
identity="$(security find-identity -v -p codesigning "$keychain" |
  sed -n "s/.*\"\(Developer ID Application: .*($APPLE_TEAM_ID)\)\".*/\1/p" | head -1)"
[ -n "$identity" ] || fail "no valid Developer ID Application identity for team $APPLE_TEAM_ID in APPLE_CERTIFICATE. Apple's certificates last one year: docs/signing.md says how to renew."

# CI opens an issue from this, a month before builds would stop being signed.
certificate="$work/certificate.pem"
security find-certificate -c "$identity" -p "$keychain" > "$certificate"
expires="$(/usr/bin/openssl x509 -in "$certificate" -noout -enddate | cut -d= -f2)"
echo "sign-macos.sh: signing as $identity, whose certificate expires on $expires"
if [ -n "${GITHUB_OUTPUT:-}" ] && ! /usr/bin/openssl x509 -in "$certificate" -noout -checkend $((30 * 86400)) > /dev/null; then
  echo "expires_soon=$expires" >> "$GITHUB_OUTPUT"
fi

mkdir "$mount"
hdiutil attach -nobrowse -readonly -mountpoint "$mount" "$unsigned" > /dev/null
mounted=1
shopt -s nullglob
apps=("$mount"/*.app)
[ "${#apps[@]}" -eq 1 ] || fail "expected one app in $unsigned, found ${#apps[@]}"
stage="$work/dmg"
mkdir "$stage"
app="$stage/$(basename "${apps[0]}")"
ditto "${apps[0]}" "$app"
hdiutil detach "$mount" -quiet
mounted=0

bash "$root/scripts/release/sign-app.sh" "$app" "$identity"
[ "$(team_of "$app")" = "$APPLE_TEAM_ID" ] || fail "the app is not signed by team $APPLE_TEAM_ID"
if [ "$mode" = notarize ]; then
  # The app is stapled itself, so it opens offline once copied out of the DMG.
  ditto -c -k --keepParent "$app" "$work/app.zip"
  notarize "$work/app.zip"
  xcrun stapler staple "$app"
  xcrun stapler validate "$app"
  spctl --assess --type execute --verbose=4 "$app"
fi

name="$(basename "$app" .app)"
version="$(json_field "$app/Contents/Info.plist" CFBundleShortVersionString)"
# Both come from the build and name a file here.
[[ "${name}_$version" =~ ^[0-9A-Za-z][0-9A-Za-z._-]*$ ]] || fail "unusable app name or version: '$name', '$version'"
rm -rf "$out"
mkdir -p "$out"
dmg="$out/${name}_${version}_aarch64.dmg"
ln -s /Applications "$stage/Applications"
hdiutil create -volname "$name" -srcfolder "$stage" -fs HFS+ -format UDZO -ov "$dmg" > /dev/null
codesign --force --timestamp --sign "$identity" "$dmg"
codesign --verify --strict --verbose=2 "$dmg"
[ "$(team_of "$dmg")" = "$APPLE_TEAM_ID" ] || fail "the DMG is not signed by team $APPLE_TEAM_ID"
if [ "$mode" = notarize ]; then
  notarize "$dmg"
  xcrun stapler staple "$dmg"
  xcrun stapler validate "$dmg"
  spctl --assess --type open --context context:primary-signature --verbose=4 "$dmg"
fi

(cd "$out" && shasum -a 256 -- *.dmg > SHA256SUMS)
echo "sign-macos.sh: signed build ready in dist/release/ ($mode)"
cat "$out/SHA256SUMS"
