# Task 4: the landed sweep

Read the index's Brief and Global Constraints first. Size: Core (it files tasks and raises the out-of-moves card
from the database, and runs again after every restart). Depends on tasks 1 and 3.

**Files:**

- New `apps/daemon/src/acceptance/verified.ts`: `isVerified` and `runVerified`.
- New `apps/daemon/src/acceptance/landed.ts`: `settleLandedRuns`, `recentlyShippedRuns`, `MAX_FIX_ROUNDS`,
  `LANDED_WINDOW_MS`, `LandedDeps`.
- New `apps/daemon/src/acceptance/unproven-card.ts`: `unprovenCardKey` and `raiseUnprovenOutOfMoves`.
- Delete `apps/daemon/src/acceptance/try-it.ts` and `apps/daemon/src/acceptance/try-it.test.ts`. `tryItStep` stays
  in `hands.ts`.
- `apps/daemon/src/acceptance/index.ts`: the exports to match.
- `apps/daemon/src/daemon/start.ts`: the Try it wiring (`tryItGh`, `pullIsInRunningBuild`, `tryIt`, `askToTryIt`,
  `askToTryItOfShippedBatches`) becomes one `settleLanded(ids)` over `settleLandedRuns`. It keeps the same four
  triggers: `batch.updated`, a run's Done, daemon start and hourly. Drop `githubPullIsIn` from this file if nothing
  else there uses it.
- `apps/daemon/src/inbox/out-of-moves-card.ts`: `OutOfMovesKind.Unproven`, its options, and its case in
  `createOutOfMovesAnswers`.
- `apps/daemon/src/inbox/service.ts`: refuse Drop It on an Unproven card unless the answer is the builder's
  (`isBuildersAnswer`), beside the acceptance card's refusal (around line 1177).
- `apps/daemon/src/daemon/start.ts`, where it builds `OutOfMovesMoves` for `createOutOfMovesAnswers` (around
  line 2076): `fixUnproven` and `dropUnproven`.
- New `apps/daemon/src/acceptance/landed.test.ts`.
- `apps/daemon/src/acceptance/AGENTS.md` and `apps/daemon/src/inbox/AGENTS.md`: the sweep and the new kind.

**Implements**, exactly (index, Interfaces): `isVerified`, `runVerified`, `settleLandedRuns`,
`recentlyShippedRuns`, `MAX_FIX_ROUNDS`, `LANDED_WINDOW_MS`, `LandedDeps`, `unprovenCardKey`,
`raiseUnprovenOutOfMoves`, `OutOfMovesKind.Unproven`, `OutOfMovesMoves.fixUnproven`, `OutOfMovesMoves.dropUnproven`.
**Calls:** `addQaChecklistSteps`, `insertUnprovenFollowUp`, `unprovenFollowUpOf`, `fixRoundOf`,
`insertAcceptanceFollowUp`, `dropTaskCriteria`, `unprovenResults`, `acceptedCriteria`, `tryItStep`,
`outOfMovesFields`, `hasCardByFoldKey`.

**`isVerified`** (pure). It is false when the newest `Gate` evidence has a non-zero exit, or when any step has
`shippedAtLimit`. Otherwise it reads the newest `Acceptance` evidence's criteria. It keeps only those the task still
names, counts accepted ones as met, and is true when `unprovenResults(criteria, detail.reviewFollows ?? false)` is
empty. With no acceptance row it is true. A Review that rejected at the limit is already `shippedAtLimit`, and so is
a QA that did (`runner/limit-ship.ts` `JUDGES_BUILT_WORK`), so "review approved" and "QA agreed" need no other
check.

**`settleLandedRuns`.** One `state.write` per run, each in its own try/catch that logs and goes on, as
`raiseTryItCards` does today. Skip any run that has not landed. Use the rule `try-it.ts` `landed` has today: shipped
with the pull request merged or never made, or delivered in place (`batchId` null) and Done. There is no installed
check. Then:

1. **Checklist (L4).** For each criterion the task names with `tryItStep(c) !== null`, add the step with
   `addQaChecklistSteps`, using the task's `goalId`, else null.
2. **Unproven (L2, L3).** `open` = the newest acceptance row's `unprovenResults`, filtered to criteria the task
   still names and has not had accepted. When `open` is empty, or `unprovenFollowUpOf(run)` is already set, or the
   card's fold key exists, do nothing. Otherwise `round = fixRoundOf(task)`:
   - When `round < MAX_FIX_ROUNDS`: `insertAcceptanceFollowUp(ctx, task, { criteria: open, note })`, where the note
     is `Attempt <round + 1> of 3: 10db couldn't prove these after the last attempt landed.`; then
     `insertUnprovenFollowUp({ taskId: followUp.id, sourceWorkstreamId: run, round: round + 1 })`.
   - Otherwise `raiseUnprovenOutOfMoves` with the open criteria and `attempts: round`.

The returned counts are for the log line. The sweep never reads Linear. The follow-up reports to the source's issue
through the BUILT chain (`linear/task-link.ts` `linearLinkOf`).

**`raiseUnprovenOutOfMoves`.** It uses `flagCard` as `inbox/failed-card.ts` does: `CardTier.Ask`,
`decidedByBuilder(BuilderOwns.OutOfMoves)`, and fold key `unprovenCardKey(run)`. Its detail is
`outOfMovesFields({ kind: OutOfMovesKind.Unproven, more: 1, batchId: null, workstreamId: run })`, and it targets the
run. The title is `10db couldn't prove "<first check>" on <task> after <attempts> attempts`, with " and N more" when
there are several. The body lists each check with what was found, then the three answers in words.

**The answers (O1-O4).**

- More: "Files one more fix task". Change: "Files one fix task with your note". Drop: "Takes these checks off the
  task".
- `fixUnproven(id, note)` reads the run's open criteria as step 2 does. It files the follow-up with the note, or the
  attempt line when there is none, and writes `round + 1` without the limit check, since the builder asked.
  `dropUnproven(id)` calls `dropTaskCriteria` with them.
- Both run in the answer's own write, as the acceptance answers do (`InboxService`'s answer hook).

**State-table rows:** L1-L8, O1-O4.

**Tests.** One new file, on real SQLite, in a temp directory, through the real stores (no mocks).
`landed.test.ts` gets one `it('files a fix task per landed attempt, then one out-of-moves card, and repeats
nothing')`:

- Seed a task with one criterion a lane can prove and one hands-only criterion, a Done run delivered in place
  (`batchId` null), and an acceptance row with the first not met and `sentBack: false`.
- Sweep: one checklist step and one follow-up at round 2. Sweep again: nothing new.
- Land the follow-up the same way, sweep: round 3. Land that one, sweep: one Unproven card, and no fourth task.
- Answer the card Drop as an agent with no `onBehalfOf`: refused. As the builder: the criterion is off the task.

Commit value card: `protects=at most two fix tasks per chain, one card, nothing twice after a restart;
fails_when=the sweep files duplicates or never stops; why_new=core: recovery and data written by a sweep;
no_claim=the Linear move`. `isVerified` gets no test of its own; this test and task 6's rows go through it.

**Spec sections:** "3.1 Every project: acceptance and Try it", the bullets "Unproven" and "Try it"; "3.2 The loop's
cards", the Out of moves row and "Run end states in the loop" (the 10db task column).
