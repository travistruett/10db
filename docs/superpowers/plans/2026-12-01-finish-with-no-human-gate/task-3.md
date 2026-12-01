# Task 3: no acceptance card at the gate

Read the index's Brief and Global Constraints first. Size: Core (what reaches the builder when a run finishes, in
every project). Depends on task 2.

**Files:**

- `apps/daemon/src/acceptance/card.ts`: remove `raiseAcceptanceCard` and `criteriaOnlyBuilderCanCheck`; add
  `raiseProductCallCard`; extend `noteDeferredCriteria`.
- `apps/daemon/src/acceptance/index.ts`: the exports to match.
- `apps/daemon/src/runner/runner.ts`: `sendBackForAcceptance` only.
- `apps/daemon/src/acceptance/card.test.ts`: change one test (below).
- `apps/daemon/src/acceptance/AGENTS.md`: "What the card says" becomes the product-call card. "Unproven criteria"
  says no card is raised at the gate and points to task 4's sweep.
- A new decision, `2026-12-01-acceptance-and-try-it-cards-stop.md`, in `docs/architecture/decisions/` (index calls 1, 3, 4). Its
  README gives the format.

**Implements**, exactly (index, Interfaces): `raiseProductCallCard`, `noteDeferredCriteria`. **Calls:**
`acceptanceMove`, `AcceptanceMove.GoOnUnproven`, `productCalls`, `unprovenResults`.

**`sendBackForAcceptance`** keeps the write and the evidence row exactly as BUILT, including `detail.sentBack`. Then:

- `noteDeferredCriteria(ctx, …)` as now. It covers C6 and C7 too (below).
- When the move is not SendBack and `productCalls(criteria)` is non-empty: `raiseProductCallCard`.
- GoOnUnproven raises nothing. The acceptance row already records what stayed open, and task 4 reads it once the
  change lands.

**`noteDeferredCriteria`** posts one notice per criterion with `DeferredProof.Unprovable` or `standing: unprovable`
and a verdict other than met. It uses the BUILT key, `deferred-criterion:<taskId>:<criterion>`, so a later pass
replaces it. The line is `Recorded as unproven: <criterion>`. The body is `"<task>" has a check that no lane can
prove and that you couldn't judge better at your desk: it is about flakes, load or many runs. 10db records it as
unproven and asks nothing.`

**`raiseProductCallCard`.** It is built like the old acceptance card, so the BUILT answers apply.

- Kind `InboxKind.Acceptance`, category `product`, recommendation null, and options `AcceptanceChoice` Accept, Drop
  and SendBack. A Send Back needs a note (BUILT refusal).
- `detail` is `AcceptanceDetail` with only the calls as `criteria` (verdict unclear), `sentBack: false`,
  `reviewFollows` false and `tryIt` false. Spread `decisionDetail({ decider: CardDecider.Builder, owns:
  BuilderOwns.ProductAndTaste })` in beside it, so `builderOwnsOf` names it.
- Title: `Your call: <task title>`. Body: `10db can't tell whether this is done without a call of yours:`, one line
  per criterion with what was found (`foundNote`), then `Say it is right as it is, that it is not needed, or what to
  change.`
- A workstream has one live card. A second pass updates it, as the old card did (`openItemsForWorkstream`). It
  returns null when there are no calls. It targets the workstream.
- Accept counts through `acceptedCriteria` (BUILT). Drop takes the criteria off the task (BUILT). Send Back files
  its follow-up (BUILT, L8).

**Untouched:** `applyAcceptanceAnswer`, `acceptedCriteria`, `noteFindingsFollowUp` (it edits whichever acceptance
card is live, now the product-call card), `InboxService.answer`'s refusals, and `inbox/delegation.ts`.

**State-table rows:** C5, C6, C7, C8, C9 (nothing at the gate), C11.

**Tests.** Change `card.test.ts`'s `it('is raised for nothing a lane cannot prove before the merge, and not at all
for a run with no commits')` into `it('raises a card only for a product call, and notes an unprovable check')`.
Keep its real-SQLite setup and assert on the inbox rows and notices. It replaces a test, so nothing is added; the
change still carries a value card: `protects=the builder is asked only for product calls; fails_when=an unproven or
unprovable criterion raises a card; why_new=core: what reaches the builder; no_claim=the sweep at landing`. The
other four tests in the file stay as they are; they test answers to stored cards.

**Spec sections:** "3.1 Every project: acceptance and Try it", the bullets "Unclear" and "Unprovable by anyone at
the desk"; "3.2 The loop's cards", the Acceptance row.
