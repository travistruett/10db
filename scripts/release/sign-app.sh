#!/usr/bin/env bash
# Signs a built 10db.app from the inside out under the hardened runtime. It runs nothing from the app,
# since a release signs beside its certificate; check-launch.sh then proves the daemon's runtime starts.
#
#   sign-app.sh <path/to/10db.app> <identity>
#
# <identity> is a Developer ID Application identity in an unlocked keychain, or "-" to sign ad hoc
# (no timestamp, no notarization): enough to check locally that the bundle runs hardened.
#
# Order matters: every Mach-O in Contents/Resources first, then the Node runtime with its
# entitlements, then the other executables, then the dictation helper in Contents/Helpers, then the
# bundle itself with the desktop's entitlements, which seals what is inside.
#
# Only the helper may have the microphone: what agents run inherits what the app and Node have.
set -euo pipefail

fail() { echo "sign-app.sh: $*" >&2; exit 1; }
[ "$#" -eq 2 ] || { echo "usage: sign-app.sh <app> <identity>" >&2; exit 2; }
app="$1"
identity="$2"
[ -d "$app/Contents/MacOS" ] || fail "$app is not an app bundle"

root="$(cd "$(dirname "$0")/../.." && pwd)"
node_entitlements="$root/apps/desktop/src-tauri/entitlements/node.plist"
desktop_entitlements="$root/apps/desktop/src-tauri/entitlements/desktop.plist"
helper_entitlements="$root/apps/desktop/src-tauri/entitlements/dictation.plist"
for file in "$node_entitlements" "$desktop_entitlements" "$helper_entitlements"; do [ -f "$file" ] || fail "missing $file"; done
node_bin="$app/Contents/MacOS/tendb-node"
[ -x "$node_bin" ] || fail "missing $node_bin"
helper="$app/Contents/Helpers/10db Dictation.app"
[ -d "$helper" ] || fail "missing $helper"
if plutil -extract NSMicrophoneUsageDescription raw -o - "$app/Contents/Info.plist" > /dev/null 2>&1; then
  fail "the app's Info.plist asks for the microphone, which only the dictation helper may"
fi

# A real identity gets a secure timestamp, which notarization requires; ad hoc can't have one.
if [ "$identity" = "-" ]; then timestamp=(--timestamp=none); else timestamp=(--timestamp); fi
# Apple's timestamp service now and then does not answer, so a signature is tried three times.
sign() {
  local try
  for try in 1 2 3; do
    codesign --force --options runtime "${timestamp[@]}" --sign "$identity" "$@" && return 0
    [ "$identity" != "-" ] && [ "$try" -lt 3 ] || return 1
    sleep 10
  done
}

is_macho() { file -b "$1" | grep -q 'Mach-O'; }

nested=0
while IFS= read -r -d '' file; do
  if is_macho "$file"; then
    sign "$file"
    nested=$((nested + 1))
  fi
done < <(find "$app/Contents/Resources" -type f -print0)

sign --entitlements "$node_entitlements" "$node_bin"
for binary in "$app"/Contents/MacOS/*; do
  [ "$binary" = "$node_bin" ] && continue
  is_macho "$binary" || continue
  sign "$binary"
done
sign --entitlements "$helper_entitlements" "$helper"
# Signing the bundle signs its main executable, the desktop binary, so its entitlements go here.
sign --entitlements "$desktop_entitlements" "$app"

codesign --verify --deep --strict --verbose=2 "$app"
# Read whole before it is searched: a grep that stops at its match would end codesign with a broken pipe.
node_signed="$(codesign --display --entitlements - "$node_bin" 2> /dev/null)"
grep -q 'com.apple.security.cs.allow-jit' <<< "$node_signed" || fail "tendb-node lost its allow-jit entitlement"
desktop_signed="$(codesign --display --entitlements - "$app" 2> /dev/null)"
grep -q 'com.apple.security.automation.apple-events' <<< "$desktop_signed" ||
  fail "the app lost its apple-events entitlement"
helper_signed="$(codesign --display --entitlements - "$helper" 2> /dev/null)"
grep -q 'com.apple.security.device.audio-input' <<< "$helper_signed" ||
  fail "the dictation helper lost its microphone entitlement"
for signed in "$node_signed" "$desktop_signed"; do
  if grep -q 'com.apple.security.device.audio-input' <<< "$signed"; then
    fail "the app or tendb-node has the microphone entitlement, which only the dictation helper may"
  fi
done

echo "sign-app.sh: signed $app as ${identity/#-/ad hoc} ($nested nested Mach-O file(s))"
