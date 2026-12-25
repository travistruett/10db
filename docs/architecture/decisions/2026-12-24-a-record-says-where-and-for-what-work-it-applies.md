# A record says where, for what work and when it applies

- **Date:** 2026-12-24
- **Amended by:** `decisions/2026-12-24-a-filter-moves-only-a-knowledge-lists-rows.md`, where the tree sits
- **Amended by:** `decisions/2026-12-25-knowledge-opens-down-to-a-file-and-says-what-applies-there.md`, what the tree offers
- **Amends:** `decisions/2026-11-03-the-context-pack-is-budgeted-in-tokens-by-shelf.md`, what is in scope;
  `decisions/2026-12-24-a-briefing-orders-rules-by-the-task-and-names-what-it-left-out.md`, the order and holding
  tokens for decisions; `decisions/2026-11-08-knowledge-is-two-tabs-with-shelves.md`, the Scope column and its filter

## Decision

- A decision or principle carries tags: `parts` (folders or files of the repository, each with everything under
  it), `kinds` (the task kinds) and `stages` (planning, building, reviewing; outside tasks is
  from `decisions/2026-12-24-tags-are-suggested-by-one-question-and-changed-in-place.md`). Several answers to one question widen
  it, several questions narrow it, and none is any. Only a project's record names parts; an area's says where
  already.
- The parts offered are read from the repository's tracked files each time (`folders/part-tree.ts`), never stored:
  apps and packages, the modules and pages inside them, and files that stand for something, such as the theme. A
  part a record names is always listed, and one the repository no longer has is listed apart.
- A record is matched to a session as sure, unsure or no (`knowledge/matching.ts`). Where says no only for a review
  or QA step with commits, whose files are all known; a kind never says no, since a task's kinds are a judge's
  guess; a stage says no when the session's stage is known. A no is not packed. An unsure record is packed after
  every sure one.
- For one topic key, only a principle that surely applies hides a broader one.
- Decisions may take 300 tokens before the unsure principles.
- An edit that names no tags keeps those of the record it replaces.
- In Knowledge the project is a tree beside the lists, and the Scope column is Applies To. The form's tree gives
  one branch one tick: the last click wins, so a deeper part narrows and its holder widens.

## Why

Areas are the only place a rule could name, and they are cut for scheduling: a project has a few dozen, a rule is
about one module, one screen or one sort of work, and most rules ended up on the whole project. On 300 of 10db's own
tasks, with hand-drafted tags on its 36 rules, the rules a task needed reached it 43% of the time without tags and
94% with them. That is a simulation on past commits, not proof that agents do better work.

Turned down:

- **More areas.** They also decide claims, copies and pictures, so splitting one for a rule changes how work runs.
- **Free-form tags.** Two names for one thing never match, and nothing says which sessions a word is for.
- **A stored tree the builder edits.** It is wrong after the next move; the repository already knows its parts.
- **Leaving out a rule whose part the task's areas don't name.** A session often works outside the areas it was
  given, and a rule it needed and never saw costs more than one it didn't need.
- **Ticking a part ticks everything in it.** Unticking one of a part's 60 then leaves 59 tags, and files directly in
  the part lose the rule without a word.
