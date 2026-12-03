# The model ladder follows the makers' lines

Size: **Feature** (routing rule, no schema). One implementer, one PR, one review.

## Brief

- **What changes for the builder:** each maker's own lines set a model's rung. Measured on 10db's own data:

  | Rung      | Anthropic | OpenAI |
  | --------- | --------- | ------ |
  | Efficient | Haiku     | Luna   |
  | Balanced  | Sonnet    | Terra  |
  | Capable   | Opus      | Sol    |
  | Frontier  | Fable     | Astra  |

  - Today, on both OpenAI accounts, implement and review run `gpt-6.2-astra` at high effort, at $2.07 a task.
  - After: implement runs Terra, and review and plan run Sol, the cheapest model that clears their need.
  - A chat's default (Discuss) is Sonnet on Claude and Terra on Codex. It is never the flagship.
- **What it buys:** the ladder no longer rests on a dead model. Today `gpt-5.4-pro` ($180, offered only on
  OpenRouter) stays "current" and sets OpenAI's top price, so Astra ranks Balanced and Sol Efficient on every
  account.
- **What could go wrong:**
  - A new family the table doesn't name ranks by price until the table learns it.
  - We'd see it on Settings › Models, and in `/models/picks` naming an unexpected model.
- **Calls you might disagree with:**
  - Terra is OpenAI's Balanced, by OpenAI's own words and the scores. Sol is Capable.
  - Legacy lines (`gpt-pro` 5.4, `gpt` 5.5, `gpt-mini` 5.4) are never chosen automatically. They can still be picked
    by hand.
- **Needed from the builder:** nothing.

## Cause

`catalogue/tiers.ts` `deriveTiers` has two problems:

1. **Supersession only sees offered models.** It finds the newest model in each family among the models some
   account offers (`profiles.ts` passes only the offered, ranked entries). `gpt-5.5-pro` is newer than
   `gpt-5.4-pro` in the same family, but no account offers it, so `gpt-5.4-pro` stays Current.
2. **One dead model anchors the bands.** Rungs are a share of the maker's top output price, so that model's
   $180 pushes every OpenAI line down a rung.

## Design

- **The makers' lines:** `catalogue/maker-lines.ts` is a table of maker → family → rung, for families, never model IDs:
  - Anthropic: `claude-haiku`, `claude-sonnet`, `claude-opus`, `claude-fable`.
  - OpenAI: `gpt-luna`, `gpt-terra`, `gpt-sol`, `gpt-astra`.

  It is data, with one line of the maker's own wording per family.
- **Ranking, for a maker the table names:**
  - A model in a named family takes the family's rung, if it is the newest model of that family among the
    offered models. An older one is Superseded; a newer model nobody offers retires nothing.
  - A model in an unnamed family released **after** the newest named family's newest model is a new line. It
    ranks by today's price bands against the maker's top named-family price.
  - A model in an unnamed family released **before** that is a legacy line: Superseded.
- **A maker the table doesn't name** keeps today's price bands, with supersession read from the offered models.
- **10db's data on top is unchanged.** Within a rung, routing already chooses by measured intelligence and cost
  (`routing/`). This PR changes no routing code.

## Parts and tests

1. `maker-lines.ts` plus `deriveTiers` reading supersession and the named anchor from the offered models; `profiles.ts` is unchanged.
2. **One test file** for `deriveTiers`. It's a pure rule table, a core test case under `.claude/rules/testing.md`.
   - A dead pricier model in a retired family moves no named line.
   - A named family maps to its rung.
   - An unnamed family is superseded if older, and price-ranked if newer.
   - Value card: `why_new` = an escaped bug (the dead-model anchor).
3. **The allowlist:** `tests/repo/src/model-names.test.ts` gets an entry for `maker-lines.ts`, with its reason:
   the makers' own lines.
4. **Decision** `docs/architecture/decisions/2026-12-03-rungs-follow-the-makers-lines.md`. It amends
   `2026-11-13-models-are-ranked-in-four-rungs.md`.
5. **Notes:** `apps/daemon/src/catalogue/AGENTS.md` names the table and the two rules.

## Provider parity

- Claude plan, Bedrock and API key: Anthropic's lines.
- ChatGPT/Codex: OpenAI's lines.
- OpenRouter: runs only under the Codex harness, so its `anthropic/*` models stay unranked, as before this PR.

## Verify after install

`GET /models/picks?account=<id>` on all four accounts, compared with the table above.
