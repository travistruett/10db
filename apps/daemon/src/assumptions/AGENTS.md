# assumptions

What a lane assumed when it asked a question, and how the answer compared.

- **Module order.** `assumptions/` sits after `delivery/` and before `mcp/`. It imports `@10db/db`,
  `@10db/contracts`, `inbox/` and `delivery/`; `mcp/`, `runner/` and `daemon/` import it. `inbox/` reaches it
  only through a hook that `daemon/start.ts` wires.
- `insertAssumption(ctx, input)` (`@10db/db`) runs in the write that raised the question's card, so a card never exists
  without its row, and a replay of the same `opId` raises neither again. `ask_human` in `mcp/tools.ts` is its
  one caller: a lane never waits, it records the option it goes ahead with and says how to undo it.
- The row is one per card (`insertAssumption`): two asks folded into one card share it, which is why
  `ask_human` raises its card with `foldPerLane`.
- `unassumedQuestionOf(db, id, since)` is the question a run assumed nothing for (a one-way door or an access question):
  its open card, else an answer already on it. `report_blocked` accepts a run that has one, and a run's turn end
  holds on it (`runner/branch-hold.ts`). Both pass the start of the current step's first session (`stepStartedAt`),
  so the two agree and a handoff within the step loses nothing.

## Answers

- `applyAssumptionAnswer` runs inside the write that records an answer (`onAssumptionAnswer` on the inbox service): the assumed option is `kept`; another option is `overridden` and files a change task; no assumption and the run already ended files it as `answered`; "Park the task" is `unanswered`.
- A change task is a normal task started like a skip follow-up, in the source's batch, from the base, or after its pull request lands (`change-start.ts`, run in the follow-up starter's pass). A failed source gets it as a dependent.
- An override while the task's latest run is not terminal (queued, running, or held on its branch) files no change task, since one cut from the base would lack the run's work and the run would go on under the old assumption. The row stays `overridden` with no change task. Only an implement session is told: `pendingOverrideNotes` (read from the rows at every session start, so a restart loses nothing) puts the builder's answer and words into its prompt (`PromptInput.overrides`), and when that session ends `markOverridesTold` moves the row to `overridden_told` (counted as an override in the rate), so the note stops repeating. A run that ends with the row still `overridden` (landed after only a review, failed, cancelled, batch abandoned) files the task: `fileEndedOverrides` runs first in each `startPendingChangeTasks` pass, which runs on every run change.
- A card whose option files a prerequisite (`lanePrerequisiteOf`) does that when the builder picks it: the task is filed, an open run's task depends on it and it is started, with no `waits-on` card, since the builder chose the wait (`decisions/2026-12-13-a-prerequisite-the-builder-chose-raises-no-waiting-card.md`). It is that answer's change task, so no second one is filed. A change task its source depends on starts from the base (`change-start.ts`), since following the source would wait for ever.
- `fileUnheldAnswers` runs when a run turns DONE or FAILED; `settleClosedAssumptions` runs at start and on each inbox change, and settles any open assumption whose card closed without it. Both are idempotent.

## Authoring prompts

`authoringPrompts(rows, now)` (`override-rate.ts`) is pure: it groups answered assumptions by `(category, topic)` over
30 days and lists a class with at least 5 `kept` or `overridden` answers where more than 20% were overridden. It is
advice only; a run still assumes every question and never parks one. `listProjects` in `daemon/services.ts` fills
`ProjectDto.authoringPrompts` from `answeredAssumptionsSince` per project on each `GET /projects` (there is no
`GET /projects/:id`; that list is the one read, so it is not a hot loop). The new-task form and the skill's `create` show the lines.
