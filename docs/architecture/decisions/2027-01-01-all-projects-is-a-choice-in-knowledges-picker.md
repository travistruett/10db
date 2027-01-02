# All Projects is a choice in Knowledge's picker

- **Date:** 2027-01-01
- **Amends:** `decisions/2026-11-03-knowledge-is-a-top-level-view-with-three-tabs.md`

## Decision

On the Knowledge page the project picker's first row is All Projects. It shows the records that target `you`, which
every project's agents get, in the same Principles and Decisions lists. New Principle and New Decision there start at
every project.

- It is part of Knowledge's address (`?scope=all`) and never the selected project, so the other pages keep theirs, and
  the picker offers it on Knowledge alone.
- Each principle shows, for each project, the share of its runs in the last 30 days whose briefing held it, counted
  since the principle was recorded (`GET /knowledge/reach`). Under a quarter is yellow for a rule with no tags. Background
  and a rule for work outside tasks say "Not sent to runs". An edit records a new principle, so its count starts again.
- The count comes from the `context.packed` events each briefing already writes. Nothing new is stored.
- Proposals stay with the project they came from, and Accept can already raise one to every project.
- A project's own list still shows these records too, since they apply there.

## Why

- **No place showed them.** The records were only readable inside a project, mixed with its own, so nobody saw the
  whole list or tidied it. It had gathered rules about one machine and one repository.
- **A rule can be recorded and never arrive.** The pack has a token budget, and a project with many rules of its own
  fills it. One rule for every project had reached 21 of 541 runs in one project and all 299 in another, and nothing said so.
- **Not a page of its own in the rail.** The lists, drawer and forms are the same. A second Knowledge entry would be one
  more place to look.
- **Not a real "all projects" selection.** The Board, Goals and Evals have no such view, so choosing it would leave them
  with nothing to show.
- **The cost.** The count reads 30 days of sessions: 0.1 s on a database with 5,600 of them, about 1 s the first time.
  It runs only when All Projects is open.
