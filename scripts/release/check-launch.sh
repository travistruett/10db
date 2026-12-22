#!/usr/bin/env bash
# Starts the Node runtime inside a signed 10db.app and loads every native module the daemon ships, so an
# app the hardened runtime would stop at launch is never published.
#
#   check-launch.sh <path/to/10db.app | path/to/10db.dmg>
#
# It runs code from the bundle, so it refuses to run where a signing secret is in the environment.
set -euo pipefail

fail() { echo "check-launch.sh: $*" >&2; exit 1; }
[ "$#" -eq 1 ] || { echo "usage: check-launch.sh <app|dmg>" >&2; exit 2; }
[ -z "${APPLE_CERTIFICATE:-}${APPLE_CERTIFICATE_PASSWORD:-}${APPLE_API_KEY_PATH:-}" ] ||
  fail "a signing secret is in the environment"
app="$1"
if [ -f "$app" ]; then
  mount="$(mktemp -d)"
  hdiutil attach -nobrowse -readonly -mountpoint "$mount" "$app" > /dev/null
  trap 'hdiutil detach "$mount" -quiet || true' EXIT
  shopt -s nullglob
  apps=("$mount"/*.app)
  [ "${#apps[@]}" -eq 1 ] || fail "expected one app in $1, found ${#apps[@]}"
  app="${apps[0]}"
fi
app="$(cd "$app" && pwd)"
node_bin="$app/Contents/MacOS/tendb-node"
daemon_dir="$app/Contents/Resources/daemon"
[ -x "$node_bin" ] || fail "missing $node_bin"
[ -d "$daemon_dir" ] || fail "missing $daemon_dir"
# Read whole before it is searched: a grep that stops at its match would end codesign with a broken pipe.
signature="$(codesign --display --verbose=2 "$node_bin" 2>&1)" || fail "tendb-node is not signed"
grep -q '^CodeDirectory .*flags=.*runtime' <<< "$signature" ||
  fail "tendb-node is not signed under the hardened runtime"
(
  cd "$daemon_dir"
  "$node_bin" -e '
    const { readdirSync } = require("node:fs");
    const addons = readdirSync(".").filter((name) => name.endsWith(".node"));
    for (const addon of addons) require("./" + addon);
    console.log(`check-launch.sh: Node ${process.version} runs hardened and loaded ${addons.length} native module(s)`);
  '
) || fail "the Node runtime did not start, or a native module did not load, under the hardened runtime"
