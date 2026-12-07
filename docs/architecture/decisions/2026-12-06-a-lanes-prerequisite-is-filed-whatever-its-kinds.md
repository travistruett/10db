# A lane's prerequisite is filed whatever its kinds

- **Date:** 2026-12-06
- **Amends:** `2026-11-27-a-lanes-proposal-is-routed-by-rule.md` (what still raised a card for a prerequisite)

## Decision

A new task a lane proposes with `prerequisite: true` is filed with no card, and the lane gets its id to wait on.
Its size, its kinds and risk words, filing switched off, a batch join, the step's cap, a `ProposalFiled` rule set
to ask, and being asked by a task that is itself a filed prerequisite no longer raise one. The kinds the lane
declared, with those its words name, go on the filed task, so its rigor and review guard what the card guarded.

A prerequisite that repeats work gets that work instead: the judge's match, the owner of a lane branch it names,
or a title match (`mcp/title-repeat.ts`, no model call). Two things still file nothing. A proposal with
`needsFiles` cards, since only the builder has the files. An ask the builder answered Not Now stays held.

A lane's question can name the task one of its options files (`ask_human`'s `prerequisite` field). Picking that
option files it and makes the asking task depend on it.

## Why

A lane on a Codex account proposed one prerequisite three times in different words, got no task id because the
work had a sensitive kind, asked a question whose "Create prerequisite" choice created nothing, and was held until
the builder acted. A task that stops to wait on the builder is a bug. Filing crosses no hard limit: it writes a
row, and the task it names runs under the same sandbox and judge as any other. The builder chose never to card a
prerequisite over keeping cards for filing switched off, the step cap and a chain of prerequisites.

What this gives up: a filed prerequisite's lane can file a further one. That is bounded only by the matching above
and by a prerequisite starting only when a task waits on it. With the judge off, asks whose titles overlap less
than 0.65 each file a task.
