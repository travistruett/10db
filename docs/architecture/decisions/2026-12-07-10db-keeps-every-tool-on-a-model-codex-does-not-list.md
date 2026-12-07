# 10db keeps every tool on a model Codex does not list

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-12-06-10db-leaves-codex-tool-deferral-to-codex.md`

## Decision

A Codex lane on a model Codex's catalog does not list keeps every 10db tool, in full, from the start. 10db
sets no `model_catalog_json` to claim the model has tool search, and no `enabled_tools` or `disabled_tools`
on its own server entry.

## Why

**Deferring is possible but not proven to work.** Codex 0.174.0 defers the tools of an unlisted model when a
`model_catalog_json` entry for it says `supports_search_tool`. Three things stand against using that:

- OpenRouter is not shown to accept it. Its
  [tool search docs](https://openrouter.ai/docs/guides/features/server-tools/tool-search) name a `tool_search`
  type and a `tool_search_output` input item, but nothing read here says it takes the search Codex runs
  itself for such a model. Only a live, billed call can show it. A lane whose model can't load a tool can't
  call `commit` or `complete_step`, which costs more than the tokens saved.
- The file replaces Codex's whole catalog, so a listed model left out of it loses its deferral. 10db would
  have to rebuild the catalog for every Codex release it adopts.
- An entry says more than "has tool search". The one tried, copied from `gpt-5.5`, also changed the other
  tools the model was offered.

**A smaller set is possible but risky.** Codex's `enabled_tools` can leave tools out, but a tool left out
can't be loaded later, and a brief, a nudge or a guard refusal can name it. A miss strands the step. The
lane without the saving still works.

The measurement is under "Each provider" in `~/Agents/notes/10db/research/2026-11-29-lane-starting-context.md`.
