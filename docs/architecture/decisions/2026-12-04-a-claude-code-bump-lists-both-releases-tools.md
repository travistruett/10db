# A Claude Code bump lists both releases' tools before the reviewed version moves

- **Date:** 2026-12-04

## Decision

`CLAUDE_TOOLS_REVIEWED.version` (`apps/daemon/src/guard/reviewed-tools.ts`) names the newest Claude Code
release whose `init` tool list was compared with the one reviewed before it.

- `TENDB_LIVE_CLAUDE=1 pnpm --filter @10db/daemon review:claude-tools`, on a Mac with a signed-in login,
  starts one session on the reviewed release and one on the pinned release with the same options, stops
  each at `init`, writes `apps/daemon/src/guard/reviewed-tools.listing.json` (both releases with their
  checksums, the names new and gone, the pinned release's list, no `mcp__` name) and prints the new and gone
  names. It never edits `reviewed-tools.ts`.
- The old release is downloaded and checked against the checksum the registry records for it
  (`fetchRegistryIntegrity`), since the repository holds only the pin's. Both releases are kept in the live
  tests' folder, never over the app's copy.
- `tests/repo/src/claude-tools-reviewed.test.ts` fails while the reviewed version differs from the pin,
  naming the command, and while the listing is not of the pinned version and checksum or compares the
  release with itself.
- One exception, named in that test: reviewed 2.1.302 with pinned 2.1.336 passes. The pin moved to 2.1.336
  without anyone listing its tools, so the reviewed version went back to 2.1.302. The exception stops
  applying when either side moves.
- A release 10db adopts by itself is still out: the list stays on the pin
  (`decisions/2026-12-04-10db-updates-its-agent-clis-within-a-major-by-registry-checksum.md`).
- What the guard allows is unchanged. A tool that is not in `tools` keeps asking under every judge.
- Providers: the list is Claude Code's, and the guard has no Codex equivalent, so a ChatGPT plan is
  unaffected. The script runs on whatever Claude login its environment gives (a plan, an API key or
  Bedrock).

## Why

The repo test only compared the two version strings, so changing one string claimed a review that had not
happened. A listing that only the script writes, tied to the pin's checksum, makes the new names show in the
pull request's diff.

No full `init` list was recorded for any release, so the script runs both releases and needs no stored
baseline. An account can change which tools a release lists; both runs use the same login, so those
differences cancel in the new and gone names. A tool that account never sees is not listed, and keeps asking.

No check can prove a person read the names. Nor can the test tell the script's listing from one written by
hand with the pin's version and checksum: that only the script writes it is a rule (`guard/AGENTS.md`), and
the file's diff is what a reviewer reads.

Turned down:

- **Committing a hand-written baseline list.** No lane can run pinned Claude Code on a plan login to take
  one, and a list nobody took from a release proves nothing.
- **Leaving the reviewed version at 2.1.336.** It claimed a review that did not happen.
- **Running Claude Code in CI.** It needs a login and would bill an account on every pull request.
