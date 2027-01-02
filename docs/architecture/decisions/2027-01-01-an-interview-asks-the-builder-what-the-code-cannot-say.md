# An interview asks the builder what the code cannot say

- **Date:** 2027-01-01

## Decision

- Knowledge has Interviews: 10db reads the project, names subjects worth a few minutes, asks 4 to 8 questions about
  one, and turns the answers into principles and decisions that already say where they apply.
- The model never looks for itself. It is shown numbered evidence (what the builder settled, what agents asked or chose
  on their own, and the busy parts with little recorded), says what to read and which patterns to count, and 10db reads
  and counts with git. A file that may hold keys is never read, and no line of one shows in a count. A subject or a
  question that cites no evidence by number is dropped. So is a subject that rests only on what the builder already
  settled.
- Each option is written with the record it would become, so picking one settles it with no wait. Only an answer in the
  builder's own words goes back to a model to be worded.
- Nothing is recorded until the builder has checked the drafts, and a save is all of them or none. An answer that ends a
  current record replaces it, and the draft says so first. Nothing else is ever replaced: a new principle gets a free
  key, and a save stops when the record it would replace has changed since the builder was shown it.
- Nothing runs until the builder asks for it, and it runs on the project's own account of any kind. An agent may list,
  find and create interviews, one of its own asking only while none is waiting to be held. Starting, answering, saving and discarding one are the builder's.
- Skip moves a question to the end once. Let Agents Decide ends it for good. A subject turned down isn't offered again.
- What a model is doing is held in memory. After a restart, an interview whose questions were being written waits to be
  started again; the answers are in the database.
- `make eval-interviews` grades each question to the model on invented projects with planted gaps and traps, and its
  results show on the Evals page.

## Why

Agents ask the same thing in several versions, mostly when nobody is there to answer: 43 of the 91 questions 10db's own
agents have asked were never answered, and the work went ahead on a guess. A rule written by hand needs the builder to
know it is missing. An interview starts from what the agents didn't know.

Turned down:

- **An agent with tools that explores the repository.** It can claim a count nobody checked, costs more, and works
  differently on each kind of account.
- **An open chat.** It has no end, and what was settled has to be dug out of it afterwards.
- **Offering interviews by themselves.** Each read costs the project's account something the builder didn't ask for.
- **Saving answers as they are given.** A rule reaches every later task, so the builder sees the words first.
