# Rungs follow the makers' lines

- **Date:** 2026-12-03
- **Amends:** `decisions/2026-11-13-models-are-ranked-in-four-rungs.md` (the cut)

## Decision

A maker's own lines set a model's rung, not a share of its top price (`catalogue/maker-lines.ts`,
`catalogue/tiers.ts`):

| Rung      | Anthropic | OpenAI |
| --------- | --------- | ------ |
| Efficient | Haiku     | Luna   |
| Balanced  | Sonnet    | Terra  |
| Capable   | Opus      | Sol    |
| Frontier  | Fable     | Astra  |

- The table names families, never model IDs, with the maker's own wording for each.
- A model in a named family takes its rung if it is the newest of that family among the models an account
  offers. An older one is Superseded. A newer model nobody offers, such as a variant a catalogue lists ahead of an
  account's list, retires nothing.
- A model in an unnamed family released after the newest named model is a new line, ranked by the price bands
  of the earlier decision against the maker's top named price. One released before is a legacy line and is
  Superseded: never chosen automatically, still pickable by hand.
- A maker the table does not name keeps the price bands, with supersession read from the offered models.
- Routing is unchanged: within a rung it still chooses by measured intelligence and cost.

## Why

Supersession saw only offered models, so `gpt-5.4-pro` stayed current though `gpt-5.5-pro` replaced it, and its
$180 output price, the top of OpenAI's ladder, pushed Astra to Balanced and Sol to Efficient on every account.
That sent implement and review to Astra at high effort. The makers say what each line is for, so their lines
set the rungs and a dead model anchors nothing. Turned down: dropping only the dead model (the next one
repeats it) and a table of model IDs (it needs a change per release).
