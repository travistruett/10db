#!/usr/bin/env bash
# Signs a built 10db.app from the inside out under the hardened runtime, then proves the daemon's
# runtime still starts and loads its native modules.
#
#   sign-app.sh <path/to/10db.app> <identity>
#
# <identity> is a Developer ID Application identity in an unlocked keychain, or "-" to sign ad hoc
# (no timestamp, no notarization): enough to check locally that the bundle runs hardened.
#
# Order matters: every Mach-O in Contents/Resources first, then the Node runtime with its
# entitlements, then the other executables, then the bundle itself, which seals what is inside.
set -euo pipefail

fail() { echo "sign-app.sh: $*" >&2; exit 1; }
[ "$#" -eq 2 ] || { echo "usage: sign-app.sh <app> <identity>" >&2; exit 2; }
app="$1"
identity="$2"
[ -d "$app/Contents/MacOS" ] || fail "$app is not an app bundle"

root="$(cd "$(dirname "$0")/../.." && pwd)"
node_entitlements="$root/apps/desktop/src-tauri/entitlements/node.plist"
[ -f "$node_entitlements" ] || fail "missing $node_entitlements"
node_bin="$app/Contents/MacOS/tendb-node"
[ -x "$node_bin" ] || fail "missing $node_bin"

# A real identity gets a secure timestamp, which notarization requires; ad hoc can't have one.
if [ "$identity" = "-" ]; then timestamp=(--timestamp=none); else timestamp=(--timestamp); fi
sign() { codesign --force --options runtime "${timestamp[@]}" --sign "$identity" "$@"; }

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
sign "$app"

codesign --verify --deep --strict --verbose=2 "$app"
codesign --display --entitlements - "$node_bin" 2>/dev/null | grep -q 'com.apple.security.cs.allow-jit' ||
  fail "tendb-node lost its allow-jit entitlement"

# The daemon's runtime has to start hardened and load every native module the bundle ships.
daemon_dir="$app/Contents/Resources/daemon"
[ -d "$daemon_dir" ] || fail "missing $daemon_dir"
(
  cd "$daemon_dir"
  "$node_bin" -e '
    const { readdirSync } = require("node:fs");
    const addons = readdirSync(".").filter((name) => name.endsWith(".node"));
    for (const addon of addons) require("./" + addon);
    console.log(`sign-app.sh: Node ${process.version} runs hardened and loaded ${addons.length} native module(s)`);
  '
) || fail "the Node runtime did not start, or a native module did not load, under the hardened runtime"

echo "sign-app.sh: signed $app as ${identity/#-/ad hoc} ($nested nested Mach-O file(s))"
