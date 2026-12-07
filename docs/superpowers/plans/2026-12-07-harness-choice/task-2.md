# Task 2: lanes, briefing, the lane sandbox, Plan and reporter sessions, pictures

Read the plan index's Brief, Global Constraints and Interfaces first. Then read task 1's report: it names the
trait fields that exist. Decision: "How a harness behaves is one daemon table".

## Files

Inventory B (`branch-sites.md`):
- `runner/runner.ts`
- `briefing/prompts.ts`
- `session-setup/loaded-line.ts`
- `sandbox/lane-sandbox.ts`
- `shape/agent-models.ts`
- `shape/plan-parts.ts`
- `daemon/shape-session-tools.ts`
- `packages/db/src/store/task-screens.ts`
- `pictures/before-rule.ts` where it pairs with the SQL
- `runner/runner.ts:6156` (found in review)

The tool-name sets listed under B: read each one and note in its module's `AGENTS.md` which harness's tool
names it holds. Change none of them in this task.

## Interfaces (quoted from the index)

```ts
export const HARNESS_TRAITS: { readonly [H in Provider]: HarnessTraits };
// fields used here: skills, ownTempRoot, picturesAsFiles, steersToolImages, readsRawPdf, refusalsExplainRules,
// reportsWriteTools, toollessRunsUnsandboxed
```

## Behaviour

- **Each ⚠ row reads its trait.**
  - `shape/agent-models.ts:11` reads the existing `capabilities.subagents`. If that flag doesn't already say
    the same thing, add `subagentModels` to the traits and say so in the pull request.
- **`shape-session-tools.ts:608` is the one security row.** It is in `createReporterPreparer`, the Linear
  reporter, not the Plan preparer.
  - Today, with no lane sandbox, a Codex reporter throws and a Claude reporter runs. A Claude reporter has no
    built-in tool, which is the comment above it.
  - After this task: `toollessRunsUnsandboxed` is `true` for Claude and `false` for Codex, and the reporter
    throws whenever it is false and there is no sandbox.
  - Don't touch `createShapePreparer`. Its no-sandbox path (`sandbox: null` with a deny-all `canUseTool`) is
    the same for every harness and stays as it is.
- **`shape-session-tools.ts:520`** (relay or broker) becomes an exhaustive switch on harness with today's two
  arms. Relay is also `input.relay` for a Claude session on another folder, so it is not a trait.
- **`prompts.ts:1199`:** the skill bodies read `skills`. The tool-name note is a separate fact: a switch on
  harness.
- **`lane-sandbox.ts:461`:** `provider` becomes required on its input, and every caller passes it.
- **`task-screens.ts:437`:** the SQL takes the list of providers whose `reportsWriteTools` is false as a bound
  parameter (`inArray`). It no longer names the literal `'codex'`. The rows it returns are the same.
- **`prompts.ts:864`** keeps its exact output for both harnesses.

## Tests

None new. Run `vitest related` on the changed files, plus typecheck and lint. The briefing snapshot and prompt
tests, the runner tests and the Plan session tests are the guard. Byte-identical prompt text is the bar.
