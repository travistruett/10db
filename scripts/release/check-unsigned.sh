#!/usr/bin/env bash
# Signs a copy of an unsigned build ad hoc under the hardened runtime and starts it (check-launch.sh), so a
# build that would crash once signed is found before it is.
#
#   check-unsigned.sh <path/to/10db.dmg>
#
# It runs code from the bundle, so it needs an Apple Silicon Mac and no signing secret in the environment.
set -euo pipefail

fail() { echo "check-unsigned.sh: $*" >&2; exit 1; }
[ "$#" -eq 1 ] || { echo "usage: check-unsigned.sh <dmg>" >&2; exit 2; }
[ "$(uname -m)" = arm64 ] || fail "needs an Apple Silicon Mac, got $(uname -m)"

here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
mount="$work/mount"
mkdir "$mount"
hdiutil attach -nobrowse -readonly -mountpoint "$mount" "$1" > /dev/null
trap 'hdiutil detach "$mount" -quiet || true; rm -rf "$work"' EXIT
shopt -s nullglob
apps=("$mount"/*.app)
[ "${#apps[@]}" -eq 1 ] || fail "expected one app in $1, found ${#apps[@]}"
copy="$work/$(basename "${apps[0]}")"
ditto "${apps[0]}" "$copy"
bash "$here/sign-app.sh" "$copy" -
bash "$here/check-launch.sh" "$copy"
