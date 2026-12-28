# Sessions: longer explanations

These extend `apps/daemon/src/sessions/AGENTS.md`, whose rules stay authoritative; each section below is text moved from it unchanged.

## How Codex's lane permissions are built

`codex-lane-permissions.ts` translates the lane's `LaneSandboxSettings`: `:minimal` read for `denyRead: ['/']`, the checkout and `allowWrite` as write, the checkout's own `.agents` as write too when it is a real directory (not a link) and no `denyWrite` covers it, since Codex makes an existing `.agents` read-only in a writable root and Claude lanes write it (`.git`, `.codex` and `.aws` stay protected; Codex still can't create a missing `.agents`, as its protection covers absent paths, a parity gap with Claude, and its unlink deny on a writable root means a lane can't remove or rename `.agents` itself, though its contents are fine), other `denyRead` as deny, a `denyWrite` as read only under a writable path and no entry elsewhere, the stricter of two entries on one path, each entry under its real path so a link and its target are one entry (Codex repeats every read and deny entry in its temp-dir rules, and a list with every alias outgrows macOS's sandbox compiler: no command runs; entries are compared on real paths too, so a link carries no grant into a denied tree and a `denyWrite` link keeps an entry on its own path, `read` when its target is readable and `deny` otherwise), each listing pattern's dir as a `read` with a `deny` on every entry under it the Claude profile keeps closed (`listedDirEntries`: mise lists its `installs` dir on every command, and its shims failed `Operation not permitted` in every ChatGPT lane without it; links are skipped, as Codex would apply their entry to the target), each `LaneSandboxSpec.secretPatterns` entry as a `deny` glob with its names case-folded by class (`[Ee][Tt][Cc]`) and again as `<glob>/*`, to keep a version installed mid-session from showing its `etc` and npmrcs. Live-checked on Codex 0.167.0 and 0.174.0 (`test/codex.live.test.ts` plants a version on the first call): Codex takes the classes and matches a path made after `thread/start` (the builtin npmrc was refused), but a glob that names a dir closes only that path, so the planted `etc/npmrc` was read; the `<glob>/*` form closes what lies in `etc` and awaits a rerun of that case, `enabled: true` with `mode: 'full'` even for no hosts

## How a Codex session maps notifications and sends

After `turn/start` the session reads notifications through `codex-mapping.ts` (`mapCodexNotification`, which updates a `CodexTurnState`; every handler parses with `safeParse` and logs only the method of a bad shape, never throws): `item/started`, `item/commandExecution/outputDelta` and `item/completed` are `tool_call`s (`codex-tool-calls.ts`: one per thread item, one edit per file of a patch, its output tail kept to 4,096 characters), `item/agentMessage/delta` and `item/reasoning/summaryTextDelta` are `text_delta` and `reasoning_delta`, a completed `agentMessage` is a `message` and text activity, `turn/plan/updated` is a `plan_update`, `thread/tokenUsage/updated` is context, `turn/started` is `usage` too (its `calls`, the session's turns, must reach the runner before the turn's first tool call), and the session's tokens are the thread's latest `total` minus a baseline (the last `total` seen outside a turn before the first turn: 0 fresh, the replay on a resume), a `contextCompaction` item is `compacted` (Codex 0.154 sends no `thread/compacted`), a `send` made while the session starts waits for the first turn, `account/rateLimits/updated` is one `rate_limit` per window (`limitTypeOf`: 300 `five_hour`, 10080 `seven_day`, else `<n>_minutes`). A failed `turn/completed` ends the session on `usageLimitExceeded` (a `rejected` `rate_limit` with the reset of the window reached, `reachedLimit` over each window's last numbers, as an update is sparse: the latest reset among those at 100%, else the fullest window's; else from `account/rateLimits/read`; then `rate_limited`), on `unauthorized` (`account_refused`, signed out) and on a `badRequest` naming the requested model (`model_refused`); any other is a `turn_complete` with `result: 'error'`. After `started` the session lists its commands (`CODEX_COMMANDS`, `codex-commands.ts`); a `send` of `/compact` or `/review [instructions]` is its own call (`thread/compact/start`, `review/start` inline), sent once no turn runs and never steered, reported `consumed` once Codex answers it. Any other `send` is `turn/steer` during a turn and `turn/start` between turns, in order, each with the message's client uuid as `clientUserMessageId` and its pictures after the text as `localImage` items naming the stored file (`ShapeImage.path`; one with no file goes as an `image` of its bytes), the prompt's with the first turn; `interrupt` answers the messages not yet handed to Codex as `stillQueued`, waits (within `STOP_GRACE_MS`, `codex-session.ts`) for the turn a `turn/start` in flight begins, sends `turn/interrupt` and waits up to `STOP_GRACE_MS` for the turn's `turn/completed`, and no message is steered into a turn an interrupt is stopping; a turn not reported ended by then ends the session `error`, so what it held goes to the next one; `stop` sends `turn/interrupt`, waits `stopGraceMs` for it, ends the process and emits one `ended`. A child exit nobody asked for ends `error` with the end of its stderr in the message only.

## The Codex-generated folder

- `sessions/codex-generated/` holds the Codex app-server protocol as the pinned release generates it:
  `ts/`, the types 10db imports with every file they import; `schema/`, the one JSON schema the item types are
  read from; and `fixtures/`, the sampled payloads, each checked against its own JSON schema as it is written
  (`scripts/codex-samples.ts`, written gzipped as `<Type>.json.gz`: the plain JSON was about 5 MB, past what a
  commit allows) of each type `codex-protocol.ts` reads; `generate:codex` refuses, naming the file and before it
  writes, a fixture over 250 KB or any file over 1 MB (`scripts/codex-fixture-limits.ts`); and a `STAMP` with the release and
  a sha256 of the rest. Only `pnpm --filter @10db/daemon generate:codex` (`scripts/codex-generate.ts`, on
  a Mac, through `ensureAgent`) writes it, replacing the whole folder; the `drift` script
  (`scripts/codex-stamp-check.ts`) checks only the `STAMP`, so CI never runs the darwin binary.
  `codex-protocol.ts` stays the runtime validator, and `codex-protocol.test.ts` holds it to the folder:
  each generated type is assignable to its schema's input, and each fixture passes the runtime schema.
  A Codex pin bump fails `drift` until `generate:codex` is run and the folder committed.

## Usage events

- A session's spend so far is a `usage` event (calls, uncached input, cache writes, cache reads, output, all session
  totals), emitted before the `context` reading it goes with; `turn_complete` carries `calls` and `cacheWriteTokens`
  as well. Uncached input is `inputTokens - cacheWriteTokens` on both providers.
  - Claude: `ClaudeStreamState.usage` (`claude-stream.ts`) counts one call per own-thread assistant `message.id`
    (subagent frames count none). Frames that share an id are one message: each figure keeps the largest value
    seen, never a sum. A `message_delta`'s output counts only while the stream's current message is the tally's
    current one, since a delta carries no id. The turn result's `cache_creation_input_tokens` are the cache writes.
  - Codex: calls are turns, counted only at `turn/started`. Every figure is the thread's latest total minus the
    baseline, as for tokens. `cacheWriteInputTokens` (0 when left out) is taken to be inside `inputTokens`, as
    `cachedInputTokens` is, so `turn_complete`'s `inputTokens` stays `input - cached` and `usage`'s uncached input is
    `input - cached - cacheWrite`, floored at 0. Neither the generated type nor the schema says so; a live thread
    confirms it.

## Entry counts of an open read base on Codex

Each thread start on a lane sandbox logs `codex sandbox entries` with `filesystemEntries` (`laneFilesystemEntries`) and the open-read scope, so the daemon log shows how near a profile is to macOS's sandbox compiler limit; `test/chat-write-codex.live.test.ts`'s lc4 registers 20 extra projects and records the count. In `machine` scope the count grows by one per secret file found in a registered project, not per project: built through `createLaneSandbox` on an empty home, 1, 21 and 41 projects with one `.env` each gave 115, 135 and 155 entries (a nested `.env.d/a/b/secret` adds none, as only the globs cover it). Whether a count that size compiles is what lc4's live run shows. A registered checkout lying directly in a skill root changes the count by session (`sandbox/AGENTS.md`). A session without `openReads` that reads nothing in the checkout gets one entry for the root and one deny for the checkout. An open-read session reads every registered checkout, so none is denied and the root opens folder by folder, about one entry per skill, whichever project it belongs to; so does a session of the checkout's own project. Whether Codex's compiler takes that with ~200 skills is unmeasured.

## The live tests

Tests inject a scripted `query`; only `claude-adapter.live.test.ts` runs real Claude Code, behind
`TENDB_LIVE_CLAUDE=1` (on the plan login, or with `TENDB_LIVE_API_KEY=1` on a keyed account whose key comes
from `ANTHROPIC_API_KEY` and stays in memory); `test/codex.live.test.ts` runs the real `codex` binary against a
fake Responses server behind `TENDB_LIVE_CODEX=1`, in a checkout outside `/tmp`. Both run the pin, or the
release `TENDB_LIVE_RELEASE_CLAUDE` / `TENDB_LIVE_RELEASE_CODEX` names (`ensureLiveAgent`, checked against the
registry's checksum). The gate never runs them; `.github/workflows/agent-cli-check.yml` runs both on npm's
newest releases every 6 hours on macOS and publishes the verdicts the daemon holds a failed release back by
(`decisions/2026-12-08-ci-tries-each-agent-cli-release-before-10db-adopts-it.md`). Keep the two files' names in
step with that workflow's matrix.
