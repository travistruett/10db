# Task 3: checkpoint signals and `keep_context`: the tools, the bridge, the stored reason

Read the index's Brief and Global Constraints first. Size: Core (a lane tool, a session write). After task 1; it can
run beside task 2. About 120 lines; no new test (task 4's wiring test covers it).

**Files.**

- `apps/daemon/src/mcp/tools.ts`: `McpDeps` gains `checkpoint` and `keepContext`; the commit handler, the
  `complete_step` handler and the real `keep_context` handler call them.
- `apps/daemon/src/runner/live-sessions.ts`: `LiveSession` gains `checkpoint` and `keepContext`.
- `apps/daemon/src/daemon/start.ts` (where `askedToHandOff` and `handoffCauseOf` are bridged, about
  `:4211-4223`) and `apps/daemon/test/engine.ts` (`createTestEngine`'s `McpDeps`): bridge the two new deps to the
  live session the same way. Check `mcp/mcp.test.ts` and `linear/reporter.test.ts`, which build `McpDeps` too.
- `packages/db/src/store/sessions.ts`: `setKeepReason`.
- `apps/daemon/src/mcp/AGENTS.md`: `keep_context` among the deferred lane tools, and what it answers.

**Interfaces it implements or calls** (quoted from the index):

```ts
// apps/daemon/src/mcp/tools.ts: McpDeps gains
/** A new commit, or a plan-first build step recording its plan. The runner decides if it is a checkpoint. */
readonly checkpoint?: (sessionId: SessionId, kind: CheckpointKind) => void;
/** keep_context's answer, from the runner; absent or with no live session, the refusal. */
readonly keepContext?: (sessionId: SessionId, reason: string) => KeepAnswer | null;

// apps/daemon/src/runner/live-sessions.ts: LiveSession gains
checkpoint(kind: CheckpointKind): void;
keepContext(reason: string): KeepAnswer;

// packages/contracts/src/handoff.ts
export const CheckpointKind = { Commit: 'commit', Plan: 'plan' } as const;
export type CheckpointKind = (typeof CheckpointKind)[keyof typeof CheckpointKind];
export interface KeepAnswer {
  readonly kept: boolean;
  readonly message: string;
}

// packages/db/src/store/sessions.ts
export function setKeepReason(ctx: WriteContext, sessionId: SessionId, reason: string): void;
```

`CheckpointKind` and `KeepAnswer` live in contracts because `mcp/` and the runner both use them, and the runner
already imports `../mcp` (`runner.ts:340`, `live-sessions.ts:4`), so a runner-side home would be a cycle.

**What to build.**

- **Commit.** After the commit handler's write succeeds with a new commit (not `alreadyCommitted`), it calls
  `deps.checkpoint?.(sessionId, CheckpointKind.Commit)`. The handler does not judge cleanliness. The runner does
  (task 4), with the `claimedChanges` it already has bound, so no git read moves into `mcp/`.
- **`complete_step`.** It calls `deps.checkpoint?.(sessionId, CheckpointKind.Plan)` only when the call records a
  plan-first build step's plan (`decisions/2026-11-18-a-rigor-can-plan-in-its-build-session-off-until-the-eval-holds.md`). A `complete_step`
  that records a step's final result is not a checkpoint. A review, plan review or QA step has finished its work
  by then, and a handoff would make a fresh session redo it. A refused or deduped call (`prior(opId)`) calls
  nothing.
- **`keep_context`.** The handler dedupes by `opId` like the others. It then returns
  `deps.keepContext?.(sessionId, input.reason)`, or task 1's refusal when that is absent or null. A refusal is an
  answer, never a throw.
- **`setKeepReason`.** It sets `sessions.keep_reason` for one session. The runner (task 4) calls it inside the same
  `state.write` as the workstream's move back to RUNNING.
- **The bridge.** `start.ts` and the test engine look the session up in `live` and call its `checkpoint` and
  `keepContext`. With no live session, `checkpoint` does nothing and `keepContext` returns null.
- **Until task 4 wires them,** the runner's `live.register` passes `checkpoint: () => {}` and a `keepContext` that
  returns the refusal, so the build stays green.

**State-table rows:** the checkpoint events (spec §4.2, as narrowed in the index's call 1) and the keep rows'
plumbing; their rules are task 2's.

**Tests.** None of its own. Task 4's wiring test drives a dirty commit, a clean commit and two `keep_context` calls
through these paths.

**Spec:** §4.2.

**Done when** the related tests of `tools.ts`, `server.ts`, `start.ts` and the sessions store pass, and
`keep_context` appears in `laneTools` without `alwaysLoad`.
