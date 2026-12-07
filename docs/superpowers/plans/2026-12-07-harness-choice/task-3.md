# Task 3: chat, trust, radar, questions

Read the plan index's Brief, Global Constraints and Interfaces first, then the reports of tasks 1 and 2.
Decision: "How a harness behaves is one daemon table".

## Files

- Inventory C, chat rows: `chat/hooks.ts`, `chat/prompt.ts`, `daemon/start.ts:2507`.
- Inventory E:
  - `trust/floor-notice.ts`
  - `radar/search-mode.ts`, `radar/search-status.ts`, `radar/owner.ts`
  - `daemon/project-question.ts`, `start.ts:3100`
  - `inbox/permission-broker.ts:492`
  - `judge/decision-offer.ts`
  - `night-report/run-figures.ts:68,70` (string literals, found in review)

## Interfaces (quoted from the index)

```ts
export const HARNESS_TRAITS: { readonly [H in Provider]: HarnessTraits };
// fields used here: searchRuns, steersToolImages, escalatesOutsideSandbox, claudeAiConnectors
```

The existing `AgentCapabilitiesDto.judge` (`JudgeKind`) answers "is this session judged by 10db or natively".
The floor notice reads it. The radar's two judge rows do not (see Behaviour).

## Behaviour

- **Web search** (`hooks.ts:825/837/947`, `radar/search-mode.ts:20`) reads `searchRuns`. `'at_provider'` means
  the search runs at the provider, unjudged, and needs the Web switch. That is today's Codex behaviour, and
  Claude's is `'as_tool_calls'`.
- **Full access** (`hooks.ts:543/557`, `chat/prompt.ts:39`, `start.ts:2507`) becomes one exhaustive
  `switch (harness)` per site, with today's two arms. The comment on the switch says what a new harness has to
  define.
- **`hooks.ts:356`** stops defaulting to Claude. It names the harness it can't read in its error, or takes it
  from the session row.
- **The floor notice** (`floor-notice.ts:30`): `floorReason` takes the session's `judge` as an argument, and
  its callers pass `capabilities.judge`. `sessions/capabilities.ts` imports `../trust`, so trust must not import
  capabilities. Today's rule equals `judge === Tendb`, so the same notice shows on the same accounts.
- **The radar's two judge rows** become exhaustive switches on harness with today's arms:
  - `radar/search-status.ts:24` runs with a null model, so capabilities can't answer, and Claude stays
    `Native`;
  - `radar/owner.ts:286–290` installs `webJudge` for Codex only. Reading `capabilities.judge` there would also
    install it on a Claude model that auto mode doesn't judge.
- **`run-figures.ts:68,70`** become a switch.
- **`project-question.ts:113`** and **`start.ts:3100`:** a pinned copy's readiness becomes one switch on
  `HARNESS_TRAITS[harness].tool`. Its Codex arm is today's `codexReady()`. Its Claude arm is today's behaviour,
  which treats Claude as ready.
- **`permission-broker.ts:492`** and **`decision-offer.ts:132`:** the harness becomes a required argument.
- **`decision-offer.ts:164`** becomes a switch on kind.

## Tests

None new. Run `vitest related` on the changed files, plus typecheck and lint. The chat hooks, trust, radar and
question tests are the guard.
