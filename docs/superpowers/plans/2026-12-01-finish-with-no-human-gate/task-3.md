# Task 3: no acceptance card at the gate

Read the index's Brief and Global Constraints first. Size: Core (what reaches the builder when a run finishes, in
every project). Depends on task 2.

**Files:**

- `apps/daemon/src/acceptance/card.ts`: remove `raiseAcceptanceCard`, add `raiseProductCallCard`, and extend
  `noteDeferredCriteria`. `criteriaOnlyBuilderCanCheck` stays until task 4, since `try-it.ts` still calls it.
- `apps/daemon/src/acceptance/index.ts`: update the exports to match.
- `apps/daemon/src/runner/runner.ts`: `sendBackForAcceptance` only.
- `apps/daemon/src/acceptance/card.test.ts`: change one test, as described below.
- `apps/daemon/src/acceptance/AGENTS.md`: "What the card says" becomes the product-call card. "Unproven criteria"
  says no card is raised at the gate.
- A new decision, `2026-12-01-acceptance-and-try-it-cards-stop.md`, in `docs/architecture/decisions/`, for index
  calls 1, 3, 4 and 7. The folder's README gives the format. It also records, as a deliberate departure from the
  spec's Out of moves row ("A coordinating agent can take it (#1184)"), that the Unproven card is the builder's
  alone: More and Change go past the round limit and Drop lowers the bar, so no agent answers it.

**Implements, exactly:**

```ts
export function raiseProductCallCard(
  ctx: WriteContext,
  input: {
    readonly workstreamId: WorkstreamId;
    readonly projectId: ProjectId;
    readonly taskTitle: string;
    readonly calls: readonly AcceptanceCriterionResult[];
  },
): InboxItemDto | null;
export function noteDeferredCriteria(
  ctx: WriteContext,
  input: { projectId: ProjectId; taskId: TaskId; taskTitle: string; results: readonly AcceptanceCriterionResult[] },
): void;
```

**Calls, exactly:**

```ts
export function acceptanceMove(input: {
  results: readonly AcceptanceCriterionResult[];
  reviewFollows: boolean;
  atLimit: boolean;
}): AcceptanceMove;
export function productCalls(
  results: readonly AcceptanceCriterionResult[],
): AcceptanceCriterionResult[];
```

**`sendBackForAcceptance`.** Keep the write and the evidence row exactly as BUILT, including `detail.sentBack`.
Then:

- Call `noteDeferredCriteria` as today. It now covers C6 and C7 as well.
- When the move is not SendBack and `productCalls(criteria)` is non-empty, call `raiseProductCallCard`.
- GoOnUnproven raises nothing. The acceptance row already records what stayed open.

**`noteDeferredCriteria`.** It posts one notice for each criterion that is not met and has
`DeferredProof.Unprovable` or `standing: unprovable`.

- Key: the BUILT `deferred-criterion:<taskId>:<criterion>`.
- Line: `Recorded as unproven: <criterion>`.
- Body: `"<task>" has a check no lane can prove and you couldn't judge better at your desk: it is about flakes,
  load or many runs. 10db records it as unproven and asks nothing.`

**`raiseProductCallCard`.** It is shaped like the old acceptance card, so the BUILT answers and refusals apply.

- Kind `InboxKind.Acceptance`, category `product`, and recommendation null. Options: `AcceptanceChoice` Accept,
  Drop and SendBack.
- `detail` is an `AcceptanceDetail` with:
  - `criteria`: only the calls;
  - `sentBack: false`, `reviewFollows: false`, `tryIt: false`;
  - spread beside it, `decisionDetail({ decider: CardDecider.Builder, owns: BuilderOwns.ProductAndTaste })`.
- Title: `Your call: <task title>`.
- Body: `10db can't tell whether this is done without a call of yours:`, then one line per criterion with
  `foundNote`, then `Say it is right as it is, that it is not needed, or what to change.`
- A workstream has one live card. A second pass updates it (`openItemsForWorkstream`).
- It returns null when there are no calls, and targets the workstream.

What the answers do:

- Accept counts through `acceptedCriteria`, Drop takes the criteria off the task, and Send Back files a follow-up
  (L8). All three are BUILT.
- In the loop, the issue waits at review until Accept or Drop (P1; task 6 wires the issue check).

**Untouched:** `applyAcceptanceAnswer`, `acceptedCriteria`, `noteFindingsFollowUp`, `InboxService.answer`'s
refusals, `inbox/delegation.ts`.

**State-table rows:** C5, C6, C7, C8, C9 (nothing happens at the gate), and C11.

**Tests.** Change `it('is raised for nothing a lane cannot prove before the merge, and not at all for a run with no
commits')` in `card.test.ts` into `it('raises a card only for a product call, and notes an unprovable check')`.

- Keep its real-SQLite setup, and assert on the inbox rows and the notices.
- The other four tests stay; they cover answers to stored cards.

Value card: `protects=the builder is asked only for product calls; fails_when=an unproven or unprovable criterion
raises a card; why_new=core: what reaches the builder; no_claim=the sweep at landing`.

**Spec sections:** "3.1 Every project: acceptance and Try it", the bullets "Unclear" and "Unprovable by anyone at
the desk"; "3.2 The loop's cards", the Acceptance row.
