# assumptions

What a lane assumed when it asked a question, and how the answer compared.

- **Module order.** `assumptions/` sits after `delivery/` and before `mcp/`. It imports `@10db/db`,
  `@10db/contracts`, `inbox/` and `delivery/`; `mcp/`, `runner/` and `daemon/` import it. `inbox/` reaches it
  only through a hook that `daemon/start.ts` wires.
- `recordAssumption(ctx, input)` runs in the write that raised the question's card, so a card never exists
  without its row, and a replay of the same `opId` raises neither again. `ask_human` in `mcp/tools.ts` is its
  one caller: a lane never waits, it records the option it goes ahead with and says how to undo it.
- The row is one per card (`insertAssumption`): two asks folded into one card share it, which is why
  `ask_human` raises its card with `foldPerLane`.
- `unassumedQuestionOf(db, id)` is the question a run assumed nothing for (a one-way door or an access question):
  its open card, else an answer already on it. `report_blocked` accepts a run that has one, and a run's turn end
  holds on it (`runner/branch-hold.ts`).
