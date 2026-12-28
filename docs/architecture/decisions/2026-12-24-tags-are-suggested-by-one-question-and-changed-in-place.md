# Tags are suggested by one question and changed in place

- **Date:** 2026-12-24
- **Amends:** `decisions/2026-12-24-a-record-says-where-and-for-what-work-it-applies.md`, the stages, and how tags
  change

## Decision

- One question to the project's own account says what up to 40 records are about (`tag-suggestions/`). It lists the
  repository's parts, the kinds of work and the stages, and an answer can only choose from them. It asks the balanced
  tier at low effort, on whichever kind of account the project has. An account that can't answer says why, and
  tagging by hand still works.
- Nothing is tagged until the builder saves it. In Knowledge, Suggest Tags asks about the records nobody has said the
  place of: the sure ones come ticked, the guesses don't. In a form the suggestions are buttons, and none is pressed.
- The sure ones stop coming ticked while the builder changes or leaves out more than 1 in 5 of those in the last five
  saves.
- Tags are saved in place, up to 40 records in one write with one `knowledge.tagged` event. The record keeps its id, and
  no version goes to Past.
- `tags_checked_at` says when someone last said what a record applies to. "Everywhere" is an answer too, so a record
  left everywhere on purpose is not suggested again.
- `outside_tasks` is a stage: work a person runs by hand around the tasks, such as merges, worktrees and starting
  agents. No step of a task is in it, so a task's briefing leaves such a record out and a chat still gets it.
- `record_decision` takes the parts a decision is about, and refuses a path the task's checkout lacks.

## Why

Tags help only once the records have them, and nobody tags 36 rules by hand. On 300 of 10db's own tasks, the rules a
task needed reached it 43% of the time with no tags, 94% with tags written by hand, and 96% or 97% with two answers of
the balanced tier, taken whole. The small tier gave 83%, and filed one rule where no task would see it. That is a
simulation on past commits, not proof that agents do better work.

Nine of those 36 rules are about running sessions by hand. Without a stage of their own they took a quarter of the
tokens in every briefing. With the hand-written tags, a decision had room in 293 of the 300 briefings with the stage
and in 8 without it.

Turned down:

- **10db's judge.** It gates what an agent may do and logs each verdict to be scored. A suggestion gates nothing, and
  the builder's save is the verdict.
- **Tagging records without asking.** A rule filed too narrowly goes missing without a sign.
- **A new version for each change of tags.** What the record says is the same, and one pass would put 36 versions in
  Past.
