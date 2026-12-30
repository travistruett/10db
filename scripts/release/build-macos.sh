#!/usr/bin/env bash
# Builds the Apple Silicon DMG, unsigned, into dist/release/ and writes dist/release/SHA256SUMS.
# It runs every dependency's build script, so it takes no secret: sign-macos.sh signs the result in a
# job of its own. Before it ends it signs a copy of the app ad hoc under the hardened runtime and
# starts its Node runtime, so a build that would crash once signed fails here. Gatekeeper rejects
# the DMG until it is signed and notarized.
set -euo pipefail

fail() { echo "build-macos.sh: $*" >&2; exit 1; }
[ "$#" -eq 0 ] || { echo "usage: build-macos.sh" >&2; exit 2; }
[ -z "${APPLE_CERTIFICATE:-}${APPLE_API_KEY_PATH:-}" ] || fail "a build must not see the signing secrets; sign its DMG with sign-macos.sh"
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

shopt -s nullglob
# The dictation helper is bundled by a release only, so a build without the SDK it needs still works elsewhere.
pnpm --filter @10db/desktop tauri build --target "$target" --bundles dmg --no-sign \
  --config src-tauri/tauri.dictation.conf.json
dmgs=("$bundle"/dmg/*.dmg)
[ "${#dmgs[@]}" -eq 1 ] || fail "expected one DMG in $bundle/dmg, found ${#dmgs[@]}"
dmg="$out/$(basename "${dmgs[0]}")"
cp "${dmgs[0]}" "$dmg"

work="$(mktemp -d)"
mount="$work/mount"
mkdir "$mount"
hdiutil attach -nobrowse -readonly -mountpoint "$mount" "$dmg" > /dev/null
trap 'hdiutil detach "$mount" -quiet || true; rm -rf "$work"' EXIT
apps=("$mount"/*.app)
[ "${#apps[@]}" -eq 1 ] || fail "expected one app in the DMG, found ${#apps[@]}"
app="${apps[0]}"
[ -s "$app/Contents/Resources/THIRD-PARTY-NOTICES.txt" ] ||
  fail "the app has no third-party notices in Contents/Resources"
plutil -extract NSAppleEventsUsageDescription raw -o - "$app/Contents/Info.plist" > /dev/null ||
  fail "the app's Info.plist lacks what src-tauri/Info.plist adds, so macOS would refuse an agent's AppleScript"
binaries=("$app"/Contents/MacOS/*)
[ "${#binaries[@]}" -gt 0 ] || fail "the app has no executables in Contents/MacOS"
for binary in "${binaries[@]}"; do
  [ "$(lipo -archs "$binary")" = arm64 ] || fail "$(basename "$binary") is not arm64-only"
done
helper="$app/Contents/Helpers/10db Dictation.app"
[ -x "$helper/Contents/MacOS/dictation" ] ||
  fail "the app has no dictation helper in Contents/Helpers; it needs the macOS 26 SDK or later to build"
[ "$(lipo -archs "$helper/Contents/MacOS/dictation")" = arm64 ] || fail "the dictation helper is not arm64-only"
plutil -extract NSMicrophoneUsageDescription raw -o - "$helper/Contents/Info.plist" > /dev/null ||
  fail "the dictation helper's Info.plist does not say why it uses the microphone, so macOS would end it"
copy="$work/$(basename "$app")"
ditto "$app" "$copy"
bash "$root/scripts/release/sign-app.sh" "$copy" -
bash "$root/scripts/release/check-launch.sh" "$copy"

(cd "$out" && shasum -a 256 -- *.dmg > SHA256SUMS)
echo "build-macos.sh: unsigned build ready in dist/release/"
cat "$out/SHA256SUMS"
