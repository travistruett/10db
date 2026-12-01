# Lane prompt cache: 1 hour or 5 minutes

## Brief for the builder

- **What changes.** Every Claude lane now sets `promptCacheTtl: '5m'` in its inline settings. Left unset,
  Claude Code writes 1-hour cache on a Claude plan login, billed at 2x base input against 1.25x for
  5 minutes. API-key and Bedrock lanes already got 5 minutes, Codex has no TTL setting, and your own
  Claude Code sessions are unchanged.
- **Why.** Lanes call often: the median gap between calls is 5 s, the p99 92 s, and 0.28% of gaps pass
  5 minutes. Claude's prompt-caching guide keeps a prompt used more often than every 5 minutes on the
  5-minute cache, which refreshes at no charge.
- **Before.** Over the 2 days before the change, every lane cache write was a 1-hour write: 110M tokens
  across 498 sessions, about 221k per session (about 442k weighted for the writes alone).
- **After, estimated.** Replaying the same transcripts at API weights, with a full rewrite after each gap
  over 5 minutes, puts the input-side cost per session about 13% lower, with no 1-hour writes. This is an
  estimate at API prices; how the Claude plan's usage meter weighs 1-hour writes is not known.
- **After, measured.** The table below is filled from real lane transcripts once lanes have run on the
  change. It is empty until then: a lane's sandbox can't read `~/.claude/projects`, so the run that wrote
  this note couldn't measure it.
- **How we'd know it went wrong.** The 1-hour share in the after row is above 0%, or the weighted input
  per session rises.
- **Needed from you.** Nothing now. A day after the release, from your own session:

  ```sh
  pnpm --filter @10db/daemon exec tsx scripts/lane-cache.ts --since <release time, ISO 8601> --write
  ```

## How the numbers are made

`apps/daemon/scripts/lane-cache.ts` reads every lane transcript under `~/.claude/projects` (a lane's project
folder's name holds `10db-worktrees`) changed in the last `--days` days (14 by default). A session is
after when its first line is at or past `--since`. Each response's usage is counted once (Claude Code
writes one line per content block, each with the whole usage). A write is 1-hour or 5-minute by the
usage's `cache_creation.ephemeral_1h_input_tokens` and `ephemeral_5m_input_tokens`. Weighted input is
input x 1 + cache read x 0.1 + 5-minute write x 1.25 + 1-hour write x 2.

## Measurements

<!-- lane-cache:begin -->

Not yet measured: run the command above.

<!-- lane-cache:end -->
