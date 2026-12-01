# Task 9: the loop's plan and check gates

Read the index's Brief and Global Constraints first. Size: Core (a no-gate loop run lands with no builder check).
Depends on task 6. Run it after task 8, since both edit `runner.ts`.

**Files:**

- `apps/daemon/src/runner/plan-approval.ts`: the `replan` variant, and the `loop` parameter of `planGate`.
- `apps/daemon/src/runner/runner.ts`, in three places:
  - the plan gate's call site (around line 2674);
  - `finishWithoutGate` (around line 6171);
  - `finishApproved`, where it calls `waitForBuilder` (around lines 2708-2711).
- `apps/daemon/src/runner/plan-gate.test.ts` and `apps/daemon/src/runner/runner.test.ts`: extend them.
- `apps/daemon/src/runner/AGENTS.md`, and `apps/daemon/src/acceptance/AGENTS.md`. The latter's "never a no-gate
  project" clause now excepts loop runs.
- Task 3's decision, `2026-12-01-acceptance-and-try-it-cards-stop.md`: add call 5.

**Implements, exactly:**

```ts
export type PlanGate =
  | { readonly kind: 'ahead' }
  | { readonly kind: 'card'; readonly reason: string; readonly owns: BuilderOwns }
  | { readonly kind: 'replan'; readonly reason: string };
export function planGate(
  steps: readonly WorkstreamStep[],
  to: number,
  asking: boolean,
  loop?: { readonly replansLeft: boolean },
): PlanGate;
```

**Calls, exactly:**

```ts
export function isLoopRun(db: DbReader, row: WorkstreamRow): boolean;
export function guardrailHits(
  paths: readonly string[],
): { path: string; kind: GuardrailKind; label: string }[];
```

Also these runner internals: `acceptanceAfter`, `sendBackForAcceptance`, `landThenDone`, `markDone`,
`waitForBuilder`, `sendBackSteps` (`team/step-flow.ts`) and `rowProcess`.

**Plan (G7, G8).** `planGate(steps, to, asking, loop)`. When `loop` is set, `asking` is ignored.

- A named call (non-empty `builderCalls`, from the plan or its review) stays `card` with its `owns` (G7).
- Every doubt return becomes `{ kind: 'replan', reason }` while `loop.replansLeft`, and `ahead` after that. The
  doubt returns are: no plan, no call list, no approving plan review, and a review with no call list.
- At the call site, `replansLeft` is `planStep.attempts < rowProcess(rigor, playbook).reviewRounds`. Here
  `planStep` is the latest Plan step. A sent-back Plan step reruns the same step, and `sendBackSteps` adds one to
  its `attempts` (B8). So the count moves, and no new counter is needed.
- On `replan`, send the run back to its Plan step with the reason as the note. Do it with `sendBackSteps` inside
  the current write, as `sendBackPlan` does, but with no card.
- `recordRuleMark` is not called for a loop run.

**Check (G4, G5, G6), for a loop run in a no-gate project.**

1. **Acceptance (G4).** At the end of the last Implement step, `finishWithoutGate` reads
   `acceptanceAfter(id, ctl, row, checkout, { command: '', summary: 'This project has no gate.' })` before its
   write, as the gate path does. Inside the write it calls `sendBackForAcceptance`, exactly as the gate path does,
   and a send-back returns there (C4).
2. **The end (G5).** The run reaches the end of its steps in one of two places:
   - `finishWithoutGate`, when the last step is Implement;
   - `finishApproved`, when it is a Review or QA step, which calls `waitForBuilder` around line 2709 (B7).

   In both, replace `waitForBuilder` for a loop run. It lands as `approveCheck` does: `landThenDone`, or `markDone`
   when there is no lane branch, with the reason `no gate: verified by its steps`.
3. **A guardrail change keeps its card (G6, B9).** Before landing, read the run's changed files (`runCommits`, as
   `checkFacts` reads them). When `guardrailHits(files)` is non-empty and the run lands outside a pull request,
   keep the BUILT `waitForBuilder`, which raises the Check card. A lane branch landed by `landThenDone` is outside
   a pull request; the ship's guardrail hold runs only for pull requests (`delivery/ship.ts`, `readHold`). G6
   covers exactly that case: a no-gate loop run, a change with `guardrailHits`, and a landing without a pull
   request (a lane branch through `landThenDone`, or a run done in place). A run that ships a pull request is left
   to the BUILT Merge card and hold (G3). This honours the builder's ruling that guardrail changes always wait for
   one card. M2 makes a loop project deliver by pull request (index, Global Constraints, "For M2").

A no-gate project outside the loop is unchanged.

**State-table rows:** G4-G8.

**Tests.**

- **Extend `plan-gate.test.ts`.** It is a pure rule table. Add three rows: in the loop, a named call is still a
  card; no call list with replans left is `replan`; the same with none left is `ahead`.
- **Add one `it` to `runner.test.ts`.** Use the real pipeline the file already builds, with a no-gate project
  that has the loop setting and a Linear-linked task.
  - A run that ends after a Review step is Done with no Inbox item.
  - The same task, changing `.github/workflows/ci.yml`, raises one `check` card.
  - The same task in a project with no loop setting raises one `check` card.

  This is core: it lands work with no human check.
- Value card: `protects=a no-gate loop run lands only after its own checks, and a guardrail change or a non-loop
  project still waits for a card; fails_when=work lands unchecked, or a loop run waits on a card; why_new=core:
  git merges with no human gate; no_claim=Linear`.

**Spec sections:** "3.2 The loop's cards", the Check, Plan and Guardrail hold rows; the brief's call 2,
"Guardrail changes still reach you".
