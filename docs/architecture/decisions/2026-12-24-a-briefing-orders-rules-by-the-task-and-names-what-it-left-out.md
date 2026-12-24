# A briefing orders rules by the task and names what it left out

- **Date:** 2026-12-24
- **Amended by:** `decisions/2026-12-24-a-record-says-where-and-for-what-work-it-applies.md`, the order and holding tokens for decisions
- **Amends:** `decisions/2026-11-03-the-context-pack-is-budgeted-in-tokens-by-shelf.md`, the order within a shelf and
  what the prompt says about what did not fit

## Decision

- Policies, and then heuristics, are packed in this order: those of the task's areas, those that match the words
  of the task's title and description (the `principles_fts` ranking the decisions already use), then the rest, the
  project's before the builder's own and the newest first. The shelves, the budget and the most specific record per
  key are unchanged. A broken index leaves the order without the matches.
- Every policy that did not fit is named by its topic key, and the three closest decisions by their question, with
  the search tool that reads them. These lines are not counted in the budget. `get_context` carries them as
  `leftOut`, and `context.packed` records the policies' ids as `policiesLeftOut`.

## Why

Within a scope, rules were ordered by topic key, so once a project held more than the budget the alphabet decided
what was dropped, and the same rules were dropped from every session. On 300 of 10db's own tasks, 17 of 36 rules
reached none of them; ordered by the task, 8 do. A count of what was left out tells a session nothing it can act
on, and a rule it must follow can't be looked up by a session that doesn't know it exists.

Turned down: a larger budget (the reason for 1,500 stands), and holding part of it for decisions. Holding 300
tokens put a decision in every briefing and pushed about four more policies out of each.
