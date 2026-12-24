#!/usr/bin/env bash
# Builds the Apple Silicon DMG, unsigned, into dist/release/ and writes dist/release/SHA256SUMS.
# It runs every dependency's build script, so it takes no secret: sign-macos.sh signs the result in a
# job of its own. Gatekeeper rejects the DMG until it is signed and notarized.
# An Intel Mac builds the same app but can't start it, so there the caller runs check-unsigned.sh on an Apple
# Silicon one. Elsewhere this script runs it before it ends.
set -euo pipefail

fail() { echo "build-macos.sh: $*" >&2; exit 1; }
[ "$#" -eq 0 ] || { echo "usage: build-macos.sh" >&2; exit 2; }
[ -z "${APPLE_CERTIFICATE:-}${APPLE_API_KEY_PATH:-}" ] || fail "a build must not see the signing secrets; sign its DMG with sign-macos.sh"
[ "$(uname -s)" = Darwin ] || fail "needs a Mac, got $(uname -s)"

root="$(cd "$(dirname "$0")/../.." && pwd)"
target=aarch64-apple-darwin
bundle="$root/apps/desktop/src-tauri/target/$target/release/bundle"
out="$root/dist/release"
rm -rf "$bundle" "$out"
mkdir -p "$out"
work="$(mktemp -d)"
mount="$work/mount"
mkdir "$mount"
trap 'hdiutil detach "$mount" -quiet 2> /dev/null || true; rm -rf "$work"' EXIT

if [ "$(uname -m)" != arm64 ]; then
  rustup target add "$target"
  # The app carries the Node of the Mac it runs on, not of this one: the pinned release, as mise.lock has it.
  locked="$(sed -n '/^\[tools\.node\."platforms\.macos-arm64"\]$/,/^$/p' "$root/mise.lock")"
  url="$(sed -n 's/^url = "\(.*\)"$/\1/p' <<< "$locked")"
  sum="$(sed -n 's/^checksum = "sha256:\(.*\)"$/\1/p' <<< "$locked")"
  [[ -n "$sum" && "$url" == *"/$(node --version)/"* ]] || fail "mise.lock has no arm64 Node $(node --version)"
  curl -fsSL --retry 3 -o "$work/node.tar.gz" "$url"
  shasum -a 256 -c - <<< "$sum  $work/node.tar.gz"
  mkdir "$work/node"
  tar -xzf "$work/node.tar.gz" -C "$work/node" --strip-components 1
  TENDB_SIDECAR_NODE="$work/node/bin/node"
  export TENDB_SIDECAR_NODE
fi

# The catalogue the release starts from until its first fetch works. It is fetched outside resources/daemon/,
# which Tauri bundles, and named to the daemon's bundle step, which copies it in and otherwise removes any
# snapshot an earlier build left there. A failed fetch stops the build (set -e).
node "$root/scripts/release/fetch-catalogue.mjs" "$out/catalogue-snapshot.json"
export TENDB_RELEASE_CATALOGUE_SNAPSHOT="$out/catalogue-snapshot.json"

shopt -s nullglob
pnpm --filter @10db/desktop tauri build --target "$target" --bundles dmg --no-sign
dmgs=("$bundle"/dmg/*.dmg)
[ "${#dmgs[@]}" -eq 1 ] || fail "expected one DMG in $bundle/dmg, found ${#dmgs[@]}"
dmg="$out/$(basename "${dmgs[0]}")"
cp "${dmgs[0]}" "$dmg"

hdiutil attach -nobrowse -readonly -mountpoint "$mount" "$dmg" > /dev/null
apps=("$mount"/*.app)
[ "${#apps[@]}" -eq 1 ] || fail "expected one app in the DMG, found ${#apps[@]}"
app="${apps[0]}"
[ -s "$app/Contents/Resources/THIRD-PARTY-NOTICES.txt" ] ||
  fail "the app has no third-party notices in Contents/Resources"
plutil -extract NSAppleEventsUsageDescription raw -o - "$app/Contents/Info.plist" > /dev/null ||
  fail "the app's Info.plist lacks what src-tauri/Info.plist adds, so macOS would refuse an agent's AppleScript"
binaries=("$app"/Contents/MacOS/*)
[ "${#binaries[@]}" -gt 0 ] || fail "the app has no executables in Contents/MacOS"
addons=("$app"/Contents/Resources/daemon/*.node)
[ "${#addons[@]}" -gt 0 ] || fail "the app has no native modules in Contents/Resources/daemon"
for binary in "${binaries[@]}" "${addons[@]}"; do
  [ "$(lipo -archs "$binary")" = arm64 ] || fail "$(basename "$binary") is not arm64-only"
done
if [ "$(uname -m)" = arm64 ]; then
  bash "$root/scripts/release/check-unsigned.sh" "$dmg"
else
  echo "build-macos.sh: not started here: run check-unsigned.sh on an Apple Silicon Mac"
fi

(cd "$out" && shasum -a 256 -- *.dmg > SHA256SUMS)
echo "build-macos.sh: unsigned build ready in dist/release/"
cat "$out/SHA256SUMS"
