#!/usr/bin/env bash
# Runs the daemon from source and the Vite UI together. They share one random dev UI token, so the browser
# UI can authenticate (the Tauri window reads the daemon's own token file instead). State lives in .dev/.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .dev
token_file=.dev/ui-token
if [ ! -s "$token_file" ]; then
  (umask 077 && node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))" > "$token_file")
fi
token=$(cat "$token_file")
export TENDB_DEV_UI_TOKEN="$token" VITE_DAEMON_TOKEN="$token"
# 1420 and 4317 when they are free, else others, so each worktree can run its own. A port variable that is set wins.
wanted="TENDB_UI_PORT:1420 TENDB_PORT:4317"
# The router and the site each get their own too: left to wrangler, both take the same one when started together,
# and one of them failing ends the whole run.
wanted="$wanted TENDB_ROUTER_PORT:8787 TENDB_SITE_PORT:8788"
wanted="$wanted TENDB_ROUTER_INSPECTOR_PORT:9229 TENDB_SITE_INSPECTOR_PORT:9230"
if [ "${TENDB_FAKE_SLACK:-off}" = on ]; then wanted="$wanted FAKE_SLACK_PORT:4399"; fi
# shellcheck disable=SC2086 # One argument for each name.
ports=$(node scripts/dev-ports.mjs $wanted)
# shellcheck disable=SC2086 # One NAME=port for each line.
export $ports
# The browser UI and the dev window both load the page from Vite on this port.
export TENDB_DEV_UI_ORIGIN="http://localhost:$TENDB_UI_PORT"
# Each is off unless set: `TENDB_JUDGE=on pnpm dev:window` turns one on to see its screens.
# Only the installed app calls Artificial Analysis; this daemon restarts on every file change.
export TENDB_BENCHMARKS="${TENDB_BENCHMARKS:-off}"
# Nor does it spend the builder's OpenRouter key on decisions.
export TENDB_JUDGE="${TENDB_JUDGE:-off}"
# Nor does it message the builder's stakeholders on the Slack bot token.
export TENDB_SLACK="${TENDB_SLACK:-off}"
# With the default off, this run never touches the installed app's Tailscale serve mapping. `TENDB_TAILSCALE=on`
# lets it run the Tailscale CLI on this Mac, which can then change the serve mapping the installed app uses.
# `TENDB_TAILSCALE_CLI=<absolute path>` runs another CLI instead, such as the e2e's fake; with the default off it
# does nothing, so set both. docs/development.md has the commands.
export TENDB_TAILSCALE="${TENDB_TAILSCALE:-off}"
# `TENDB_FAKE_SLACK=on` turns Slack on against a fake one (scripts/fake-slack.mjs) with made-up workspaces:
# connect with the token xoxb-fake-acme or xoxb-fake-globex. Nothing reaches the real Slack.
if [ "${TENDB_FAKE_SLACK:-off}" = on ]; then
  node scripts/fake-slack.mjs &
  export TENDB_SLACK=on TENDB_SLACK_API="http://127.0.0.1:$FAKE_SLACK_PORT"
fi
export TENDB_DATA_DIR="${TENDB_DATA_DIR:-$PWD/.dev/data}"
# A dev daemon's worktrees stay in .dev too, never in the installed app's ~/.10db/worktrees. Beside the data
# dir, not in it: the daemon refuses a worktree root under its data dir.
export TENDB_WORKTREE_ROOT="${TENDB_WORKTREE_ROOT:-$PWD/.dev/worktrees}"
export VITE_DAEMON_URL="${VITE_DAEMON_URL:-http://127.0.0.1:$TENDB_PORT}"
echo "10db dev: UI $TENDB_DEV_UI_ORIGIN, daemon http://127.0.0.1:$TENDB_PORT"
override=$(node scripts/dev-ports.mjs --tauri-config "$TENDB_UI_PORT" "$(pwd -P)")
echo "Desktop window, in another terminal: pnpm --filter @10db/desktop dev:shell${override:+ --config '$override'}"
# `TENDB_DEV_PACKAGES` holds pnpm's filters for a run of some of the packages; every one with a `dev` script runs without it.
# shellcheck disable=SC2086 # One argument for each word.
exec pnpm -r --parallel --if-present ${TENDB_DEV_PACKAGES:-} run dev
