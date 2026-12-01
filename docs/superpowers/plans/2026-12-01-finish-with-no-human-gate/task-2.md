# Task 2: the acceptance read

Read the index's Brief and Global Constraints first. Size: Core (the rule table that decides what is sent back,
what is set aside, and what reaches the builder). Depends on task 1.

**Files:**

- `apps/daemon/src/acceptance/ask.ts`: two questions per criterion in the second call.
- `apps/daemon/src/acceptance/read.ts`: `readAcceptance` sets `standing`. `unprovenResults`, `acceptanceMove` and
  `productCalls` change as described below.
- `apps/daemon/src/acceptance/index.ts`: export `productCalls`.
- `apps/daemon/src/runner/runner.ts`: the one-line rename in `sendBackForAcceptance`, `GoOnWithCard` →
  `GoOnUnproven`, so typecheck holds. Task 3 changes what that branch does.
- `apps/daemon/src/acceptance/read.test.ts`: extend only.
- `apps/daemon/src/acceptance/AGENTS.md`: "The questions" and "Unproven criteria".

**Implements, exactly:**

```ts
export function readAcceptance(input: {
  criteria: readonly string[];
  accepted: ReadonlySet<string>;
  first: Probabilities;
  second: Probabilities;
  judgeable: Probabilities;
  desk: Probabilities;
  product: Probabilities;
  firstFloor: number;
  secondFloor: number;
}): AcceptanceCriterionResult[];
export function unprovenResults(
  results: readonly AcceptanceCriterionResult[],
  reviewFollows: boolean,
): AcceptanceCriterionResult[];
export const AcceptanceMove = {
  GoOn: 'go_on',
  SendBack: 'send_back',
  GoOnUnproven: 'go_on_unproven',
} as const;
export function acceptanceMove(input: {
  results: readonly AcceptanceCriterionResult[];
  reviewFollows: boolean;
  atLimit: boolean;
}): AcceptanceMove;
export function productCalls(
  results: readonly AcceptanceCriterionResult[],
): AcceptanceCriterionResult[];
```

**Calls, exactly:**

```ts
export async function checkAcceptance(
  deps: { readonly judge: Judge; readonly floors: { readonly first: number; readonly second: number } },
  input: AcceptanceInput,
  signal: AbortSignal,
): Promise<AcceptanceRead | null>;
export function deferredProof(criterion: string): DeferredProof | null;
```

**The two questions.** They are asked only in the second call (`AcceptanceSecond`), beside `judgeable_<n>`, for the
criteria that call is asked about. They are keyed through `questionsFor`, whose `withJudgeable` grows into a set of
extra question kinds, and read back with `byCriterion`, as `judgeable` is.

- `desk_<n>`, asked only when `deferredProof(criterion)` is null.
  - Instructions: "Could the builder, at their desk with the app and this change, judge this criterion better than
    an agent working in a sandboxed copy of the repository? A criterion about what many runs, a load or a later
    measurement show can't be judged better at a desk."
  - True: "The builder could judge it better." False: "The builder could not judge it better."
- `product_<n>`.
  - Instructions: "Does settling this criterion need a product or taste call that only the builder can make,
    rather than more work or more proof?"
  - True: "It needs the builder's product call." False: "It needs work or proof, not a product call."

**The rule (`readAcceptance`).** First match wins, for each criterion:

1. Accepted, not asked, or met: as BUILT, with no standing.
2. `deferredProof(c) === DeferredProof.Unprovable`: the BUILT verdict, plus `standing: unprovable` (C6).
3. Unclear because it can't be judged from the change (`judgeable < f2`), and `desk <= 1 - f2`: `standing:
   unprovable` (C7).
4. Unclear, and `product >= f2`: `standing: product_call` (C8).
5. Otherwise as BUILT. A missing `desk` or `product` answer sets nothing (C11).

**`unprovenResults`.** Besides the BUILT `deferredProof` kinds, it leaves out:

- any result with a `standing`;
- any `proofNeedsHands` criterion (C9), since hands-only criteria go to the checklist at landing.

The BUILT `reviewFollows` clause for an unclear criterion stays.

**`acceptanceMove`.**

- GoOn when nothing is unproven.
- Otherwise SendBack when the run is not at its limit, and GoOnUnproven when it is.

Every result that is left can be proved by a session, so the BUILT `sessionCanProve` branch goes.

**`productCalls`:** the results whose `standing` is `product_call`.

**State-table rows:** C1-C11, as the read decides them. Task 3 acts on them.

**Tests.** Extend `read.test.ts`. It is a pure rule table, so it is core.

- One new `it` in the `readAcceptance` describe, with five rows:
  - a pattern criterion gets `unprovable`;
  - unclear, can't be judged, desk no gets `unprovable`;
  - the same with desk yes gets no standing;
  - unclear with product yes gets `product_call`;
  - not met with product yes gets no standing.
- In the `acceptanceMove` describe:
  - the two existing tests change from "raises a card" to GoOnUnproven;
  - the your-hands test becomes: a hands-only criterion alone is GoOn.

Value card: `protects=what is sent back, set aside or asked; fails_when=a fixable criterion is set aside, or a
product call is sent back; why_new=pure rule table; no_claim=the judge's answers themselves`.

**Spec sections:** "3.1 Every project: acceptance and Try it", the bullets "Unprovable by anyone at the desk" and
"Unclear".
