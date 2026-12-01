# Claude plan sessions share the plan's rise by weighted tokens

- **Date:** 2026-11-30

## Decision

A Claude plan session's `sessions.limit_share` is read from the plan's own usage meter, not from token counts:

- The Claude adapter asks Claude Code for its structured `/usage` data (the Agent SDK's experimental
  `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`) just before the prompt and before each
  `turn_complete`, for `AccountKind.ClaudeSubscription` lanes only, and emits a `plan_usage` event (each window
  from 0 to 1).
- The runner's per-daemon `PlanMeter` (`accounts/plan-meter.ts`) sees every reading by every session on an account.
  Each rise of a window since its previous reading is split among the sessions running in that interval, by the
  weighted tokens each used since the window last moved. Readings come from each session's own process, land in no
  set order and may be cached, so a fall with a new `resets_at` (moved by an hour or more; a real reset moves it by a
  whole window) is a reset and its rise is the new value, while a fall in the same window is a stale reading: it
  charges nothing and keeps the higher value, so the next rise is not counted twice. A reading whose `resets_at` is
  an hour or more earlier is from before the last reset and is ignored. Without `resets_at` on both readings, only a
  fall to under half is a reset. A reading that moves nothing leaves each session's token mark where it was. When no
  session used tokens the split is equal. Shares of an interval add up to its rise exactly. The ceiling window is `seven_day`, else
  the longest (`ceilingLimit`).
- A rise before a window's first reading, after its last, or while no session ran belongs to no session. A session
  that joins mid-interval takes the next reading as its baseline. The last session to leave an account clears its
  windows, so an idle gap is never charged to the next lane.
- Weights are the API's price ratios against uncached input: output 5, cache read 0.1, cache write 1.25. They are a
  guess; they decide only how concurrent lanes split a rise, never its size.
- A Claude plan session's `rate_limit_event` no longer feeds `limit_share` (the two sources may round differently, and
  a small fall would read as a reset). A keyed, Bedrock or OpenRouter session never reads the meter and keeps a null
  share; Codex keeps the raw rise of its own reports.

One day's attributed shares, summed over the sessions that ran, equal the plan meter's rise that day, less the rise
before the first reading, after the last, and while no session ran.

## Why

Claude sends `rate_limit_event` only when a limit's status changes, so most sessions heard under two reports (no
rise), and the raw rise is the account's whole, which every concurrent lane would claim. The meter is one number per
account, so the split has to be made where every session's reading is seen. The endpoint is experimental and may be
cached or whole-percent, so a short session can read 0 and the day's sum is the figure to trust; a failed read leaves
null, counted as unmeasured as before. Use outside 10db during a lane still lands on 10db's lanes: the ceiling
stops early, never late. A session that dies without a `turn_complete` has no final read; its last interval goes to
later readers or is dropped. Turned down: a Codex `PlanMeter` (its concurrent lanes still each count the whole rise,
a follow-up) and token weights from data (none exists yet).
