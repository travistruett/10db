# apps/daemon/src/decision-replay

Asks OpenRouter's decision models a decision's logged calls again and scores them against what happened
(`decisions/2026-12-13-a-decision-replay-scores-models-against-what-happened.md`). `replay.ts` previews and runs,
`truths.ts` says what happened after a call, `score.ts` holds an answer against it.

- A decision is replayable when `truths.ts` can say what happened: add it to `ReplayDecision`
  (`@10db/contracts`) with its case there. `judge.ts` stores the question as asked by itself; a truth read from an
  Inbox item also needs its caller to pass `subject` and record the outcome.
- A replay applies the input window itself, through `inputKeptSince` on the clock at that moment: at the preview,
  when the run picks its calls, and before each send (`isReplayable`), because the prune runs only daily. So a run
  may send fewer calls than its preview counted. A new send path, or a retry, checks `isReplayable` first.
- The spend cap counts a call that failed or reported no cost at its bound, since it may have been billed. Keep it
  that way: the run must not spend past the estimate the builder saw.
- The run is in memory and aborted on shutdown; a model's row is saved only when the model finishes, so an aborted
  model leaves its earlier result. Moving Decisions to another account ends the run.
