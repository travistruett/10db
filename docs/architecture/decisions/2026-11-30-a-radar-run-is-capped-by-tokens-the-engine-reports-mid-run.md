# A Radar run is capped by the tokens its session reports mid-run

- **Date:** 2026-11-30

## Decision

- A run's cap is the topic's `capTokens`, else Settings › Radar's (300,000). The count is the session's uncached
  input, cache writes and output tokens, taken from the usage events the session sends as each model call raises
  them; cache reads are not counted.
- Past the cap, 10db stops the session and settles the run `failed` with "Stopped at its cap of N tokens"; a turn
  end that races the stop cannot replace the reason. The run's `tokens` column is the count.
- There is no dollar cap: usage events carry no dollars until a turn ends, and a run is a single turn.

## Why

A cap that is read at the turn's end stops nothing, and the engine already sees every usage event; handing them
to the owner is one optional hook. Cache reads are cheap and a research run re-reads its context many times, so
counting them would stop runs that cost little. Pricing tokens in the daemon to enforce dollars would duplicate
the catalogue's prices.
