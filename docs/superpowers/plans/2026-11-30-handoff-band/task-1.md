# Task 1: contracts for the band, `keep_context` and the note's files; the fake's window

Read the index's Brief and Global Constraints first. Size: Core (it defines the runner's handoff vocabulary). First
card; nothing before it. About 120 lines.

**Files.**

- `packages/contracts/src/handoff.ts`: `HandoffArm` gains `Control`, `A`, `C`; `BandArmName`, `BandArm`,
  `BAND_ARMS`, `BAND_MIN_WINDOW_TOKENS`, `BAND_BRIEFING_MARGIN_TOKENS`, `LEARNING_PAIR`, `learnsBand`,
  `HandoffOrientation`; `HandoffInput` gains `orientation: HandoffOrientation.optional()`.
- `apps/daemon/src/runner/handoff-measures.ts`: drop its own `BAND_MIN_WINDOW_TOKENS` and import the contracts one.
- `packages/contracts/src/mcp-tools.ts`: `McpToolName.KeepContext`, its input and output.
- `apps/daemon/src/sessions/fake-script.ts` and `fake-session.ts`: the `context` step takes an optional
  `maxTokens` (a positive integer), default `200_000`, and reports `totalTokens` as
  `Math.round(percentage / 100 * maxTokens)`. The fake is the boundary mock for Claude (`.claude/rules/testing.md`),
  so its script vocabulary is not test-only code.
- `packages/contracts/generated/`: regenerate (`pnpm --filter @10db/contracts generate`).
- `packages/contracts/AGENTS.md` if it lists `handoff.ts`'s exports; `apps/daemon/src/sessions/AGENTS.md` for the
  fake's new field.

**Interfaces it implements** (quoted from the index):

```ts
export const HandoffArm = { Percent: 'percent', Control: 'control', A: 'a', C: 'c' } as const;
export type BandArmName = typeof HandoffArm.Control | typeof HandoffArm.A | typeof HandoffArm.C;
export interface BandArm { readonly soft: number; readonly firm: number; readonly stop: number }
export const BAND_ARMS: Readonly<Record<BandArmName, BandArm>> = {
  [HandoffArm.Control]: { soft: 300_000, firm: 380_000, stop: 400_000 },
  [HandoffArm.A]: { soft: 200_000, firm: 300_000, stop: 400_000 },
  [HandoffArm.C]: { soft: 400_000, firm: 450_000, stop: 500_000 },
};
export const BAND_MIN_WINDOW_TOKENS = 800_000;
export const BAND_BRIEFING_MARGIN_TOKENS = 50_000;
export const LEARNING_PAIR = { handoffPct: 30, nudgePct: 40 } as const;
export function learnsBand(project: { readonly handoffPct: number; readonly nudgePct: number }): boolean;
export const HandoffOrientation = z.object({
  files: z.array(z.object({ path: z.string().min(1).max(500), why: z.string().min(1).max(200) })).max(12),
});
// McpToolName gains KeepContext: 'keep_context'.
// McpToolInputs.keep_context = z.object({ reason: z.string().min(1).max(500), opId: OpId })
// McpToolOutputs.keep_context = z.object({ kept: z.boolean(), message: z.string() })
```

`learnsBand` is true exactly when the pair equals `LEARNING_PAIR`.

Adding `KeepContext` to `McpToolName` makes `McpToolInputs`, `McpToolOutputs` and `TOOL_DESCRIPTIONS` demand an
entry (their `satisfies` clauses), and `createToolHandlers` a handler. Task 3 writes the real handler. So this
card adds its description and a handler that answers
`{ kept: false, message: '10db: keep_context is offered only after 10db asks you to hand off now.' }`, which is
correct for every state but Firm.

**Description** (`TOOL_DESCRIPTIONS.keep_context`): "Only after 10db's firm handoff nudge: say once why the context
you hold is worth more than a fresh session's, and go on. At the band's stop you hand off regardless." It is not
added to `ALWAYS_LOADED_LANE_TOOLS`, so Claude loads it through tool search.

**State-table rows:** none.

**Tests.** None. The schemas are exercised by tasks 2 and 4.

**Spec:** §3 (the note), §4.1 (lines), §4.2 (`keep_context`).

**Done when** typecheck and lint pass across the workspace, `generated/` is regenerated, and the related tests of
`handoff-measures.ts` and the fake still pass.
