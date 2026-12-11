# A chain of prerequisites asks the builder once

- **Date:** 2026-12-11
- **Amends:** `2026-12-06-a-lanes-prerequisite-is-filed-whatever-its-kinds.md` (a filed prerequisite's lane filing a
  further one)

## Decision

A lane's new prerequisite is filed as before, except in three cases, where 10db files nothing and raises one
question card for the builder instead:

- the lane's task is itself a prerequisite 10db filed (`autoFiledPrerequisiteOf`);
- it names a path that the lane's task or a task waiting on it also names and that the lane's checkout lacks, or its
  title shares at least 0.65 of its words with one of those tasks' titles (`mcp/prerequisite-chain.ts`);
- the lane says the missing thing is the builder's to make (`propose`'s `needsBuilder`: a plan, a spec, a product
  decision).

The card (`mcp/chain-question.ts`) offers It's There Now, File It as a Task and Do Without It, plus Park the task.
Its fold key is the lane's task, so the lane asking again joins it. Nothing is assumed, so the run holds on the card
when its turn ends and the answer sends it back. File It as a Task files the prerequisite the lane asked for and makes
the task wait on it. The same check runs on an `ask_human` whose assumed option would file a new prerequisite. A
prerequisite never joins a task in its own chain, which would be a loop.

The Board marks each live auto-filed prerequisite with its depth in the chain. Auto-start also reads a task's own
Linear issue before it takes the task (`linear/start-gate.ts`): an issue whose next step is to plan first, or that open
issues block, is passed over and its card says why. The verdict is kept for an hour; an unreadable issue holds
nothing, and the builder's Start never asks.

## Why

On Ampsio, AMP-110 needed a plan that only a planning session with the builder could write. Over about 90 minutes 10db
filed four nested prerequisites, each restating the same missing `plans/lists/monday-list`, with no card. A filed
prerequisite's lane filing a further one was the cost the earlier decision accepted. A chain that keeps naming the
same missing thing will not make progress, and the builder is the one who can end it. AMP-110's roadmap entry
said a planning session details its plan when it becomes ready, so Auto-start should not have taken it at all.

What this gives up: a legitimate prerequisite of a prerequisite gets a card instead of a task, and a prerequisite
that names a path its parent task is meant to create is carded too. Each costs the builder one answer.
