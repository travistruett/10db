# apps/daemon/src/acceptance

- `acceptance/` asks, after a run's final gate passes, whether each acceptance criterion of the task is met by the
  run's change (`~/Agents/notes/10db/specs/2026-11-25-acceptance-checks-each-criterion-design.md`, "The questions").
- `read.ts` is the pure rule table. Probability maps are keyed by criterion text, never by position. The first call
  (`acceptance`) settles a criterion only as met (`p >= floor`); every other criterion the builder hasn't accepted
  goes to `secondQuestions`. The second call (`acceptance_second`) reads met (`p >= f`), not met (`1 - p >= f`) or
  unclear. A call with no answer leaves what it was asked `unread`, which never holds a run up. Floors are
  clamped to at least 0.5. `acceptanceMove` is the order the runner decides in, inside its write.
- The second call asks three extra questions per criterion beside `met_<n>`, keyed by `questionsFor` and read back
  with `byCriterion`: `judgeable_<n>` (can it be judged from the change), `desk_<n>` (could the builder at their desk
  judge it better than a lane; not asked when `deferredProof` already decides the criterion) and `product_<n>` (does
  settling it need a product or taste call only the builder makes). `readAcceptance` turns them into a
  `standing` on the result, first match wins: a criterion matching `DeferredProof.Unprovable` is `unprovable`;
  unclear because it can't be judged and `desk <= 1 - floor` is `unprovable`; unclear and `product >= floor` is
  `product_call`. A missing `desk` or `product` answer sets nothing, so the criterion falls to the send-back path.
  A criterion left to later or the pull request's checks, or one only the builder can try (`builderOnlyOrDeferred`),
  is never asked as a product call: it is a checklist step or a deferred notice, never a card.
- `ask.ts` is the one place that calls the judge (`checkAcceptance`): it maps question ids (`met_<n>`) to and from
  criterion text, caps the diff at `ACCEPTANCE_DIFF_CAP` characters (past it: the file list and each file's first
  hunks), and never throws. It returns null when the first decision isn't ready. The runner calls it outside its
  write; the verdicts are recorded as one `acceptance` evidence row.

## Unproven criteria (`what-reaches-the-builder` spec §3, §9 stage 7)

- A criterion is unproven when it reads not met, or unclear with no Review to read it (`unprovenResults`), and has no
  `standing` and is not hands-only (`proofNeedsHands`: those go to the QA checklist when the change lands). A
  `product_call` is never sent back (`productCalls` lists them for the card). While the rigor's rounds last,
  `acceptanceMove` sends the run back for proof; at the limit it is `GoOnUnproven`, which raises no card at the gate
  (the acceptance row records what stayed open, and the landed sweep files it as a fix task). Nothing a rule, judge or agent does
  accepts it. `Accept` and `Drop` on the card are refused unless the builder answers (`InboxService.answer` throws
  `InboxAnswerRefused` for any other `Answerer`) or a coordinating agent answers a kind the builder delegated to it
  (`inbox/delegation.ts`; kind `acceptance`). `acceptedCriteria` counts
  only answers `isBuildersAnswer` accepts: the builder's own, or an agent's stored with `onBehalfOf: builder`.
- A criterion only the builder can prove (a device, the host, a sign-in, a live run: `proofNeedsHands` in `hands.ts`, a closed
  pattern table) is never sent back, since no round could prove it, and no card is raised for it at
  the run's gate: the change is not landed yet, so the builder has nothing to try. The acceptance evidence row records
  `reviewFollows`.
- The landed sweep (`landed.ts`, `settleLandedRuns`) looks at a run once its change has landed (`runLanded`: its batch
  shipped with its pull request merged or never made, or, with no batch, the run is Done; no installed-build check). It
  runs on `batch.updated`, on a run's Done, on any change to a fix task (`settleFixTaskSource` settles the run it was
  filed for, found by `sourceRunOfFixTask`), and at daemon start
  over `recentlyLandedRuns`: the runs of batches shipped and the runs delivered in place that finished within
  `LANDED_WINDOW_MS`, so a sweep missed or failed when a run landed is made up. Hourly it looks only at
  `landedRunsDueHourly`: runs landed in the last day or whose evidence or task changed in it, and runs a fix task was filed for. A new way for an older
  landed run to change on its own must settle it or join that list. Each run is one `state.write` so a
  repeat finds what the last one wrote. It never reads Linear. Per run, in order:
  - It skips a run that has any Acceptance card that is not a product-call card (`builderOwnsOf`), in any state
    (`itemsForWorkstreamOfKind`): the old cards handled it. The first sweep after an upgrade therefore re-files nothing
    for earlier runs; `openResults` also reads nothing from a row stored before `reviewFollows` was recorded.
    A row that sent the run back is read: a landed run whose last read was a send-back had no later pass write one.
  - Each criterion the task names that has to be tried (`tryItStep`) goes on the QA checklist (`addQaChecklistSteps`) with
    why it is the builder's, unless the run already has a stored Try it card (fold key `try-it:<run>`). One only the
    builder can try (`onlyBuilderBecause`) always goes; any other goes only when no agent checked it (`agent-check.ts`,
    `agentCheckOf`: a `Checked:` or `Checklist:` line in the newest build report or approving QA verdict, never read
    from a run a review refused). `builderChecks` adds the task's other criteria (`askedStepsOf`);
    `settleBuilderChecks` does it on a task's change after it landed, and takes the unticked ones off
    (`decisions/2026-12-30-agents-check-first-and-the-builder-gets-the-rest.md`).
  - Each open result is placed first (`place.ts`, `CriterionClass`): the read stores `class` (and the lane's
    `drafted` line, from `Checklist: <criterion> :: <how>` via `checklistTextOf`), else the closed tables place it
    (deferred, process = Void, hands = Builder, outside-repository = Outside), else the judge's `repo` question
    ("can a change to this repository's files make this true?", asked only for a not-met or unclear criterion no table
    places; no answer keeps Code). Builder and Outside go to the checklist (Outside with the drafted text), Void gets
    one Activity notice at acceptance (`noteDeferredCriteria`), and none raises a card or a task. A measurement
    10db can't time and the lane didn't record is a Builder step; an owned or untimed one stays on the task.
  - The Code criteria the last acceptance row left unproven that the task still names and the builder has not accepted file
    one fix task (`insertAcceptanceFollowUp`, with the note "Attempt n of 3 …"), recorded in `unproven_follow_ups` with
    its round (`setUnprovenFollowUp`). A chain has three rounds in all (`MAX_FIX_ROUNDS`): the original attempt and at
    most two fix tasks. A fix task's own landed run is swept the same way, with its round from `fixRoundOf`, which
    counts along the whole follow-up chain: a follow-up another path filed (retry limit, Change It, skip) continues
    the count and never restarts it. A fix
    task whose run changed nothing (`changedNothing`: `NothingBuilt`, or no commits on its last acceptance read) is
    settled by the run it was filed for (`settleEndedFix`), so nothing is listed twice: while the chain has a round left
    one more task is filed to check rather than build (`checkNote`), and what that one can't show goes to the checklist
    as "Couldn't prove: …" on the source's task. A step already on the list files nothing.
  - At the limit, or once the fix task was cancelled or its row is gone, the sweep does nothing more and asks nothing
    (`decisions/2026-12-24-the-inbox-holds-only-what-is-the-builders-to-decide.md`). `openChecksOf` answers what a
    task's merged change left open, less what a later landed fix task proved; the drawer is the only place that says it,
    so a change that hides it there hides the gap for good. `closeOpenCheckCards` closes an earlier 10db's cards at start.

## Criterion marks (`criterion-marks.ts`)

- Pure, and injected into sizing by `daemon/start.ts` (`classifyCriteria`), since sizing never imports `acceptance/`.
  `markByRules` places a criterion by the closed tables, first match wins: a `deferredProof` pull-request-checks
  criterion (10db reads the checks when the project delivers by pull request, else the builder after landing), a
  `Later` one (builder, after landing), an `Unprovable` one (nobody), one that `ownedMeasureOf` names for the project (`ten_db_measures`, at
  landing), one that `asksForMeasurement` (the judge reads the lane's record during the run), one that
  `proofNeedsHands` (an agent during the run, or the builder, QA checklist, where `onlyBuilderBecause` says so). Null
  leaves the criterion to the judge.
- `markByJudge` reads the three answers the sizing service asks before any change exists (`judgeable_<n>`,
  `desk_<n>`, `product_<n>`; `criteria_kind` decision): `product >= floor` is the builder during the run; `desk >=
  floor` with `judgeable < floor` is the builder after landing; anything else, a missing answer included, is the
  judge during the run. A mark is advice: nothing waits on it.

## Verified (`verified.ts`, the rule for Linear Done)

- `isVerified` (pure) is true only on a full read of a run: its newest gate passed, every Review and QA step approved
  (a review rejected at its limit keeps its Reject, so shipping it never counts), and every provable criterion (not
  hands-only, not `deferredProof`) is accepted or has a result in the newest acceptance row that is not unread, not a
  product call and not `unprovenResults`. No acceptance row, or a send-back as the newest, is an unread run. Hands-only
  criteria alone need no row. `runVerified` reads those inputs from the store.
- `chainVerified` (pure) is the issue's rule over its follow-up chain: something landed, no task is open, the newest
  landing is verified, and every landing that is not was followed by a live later task. `linear/loop.ts` builds the
  chain (`issueVerified`) and `statusMoveOf` calls it; nothing here reads or writes Linear. A landing's time is when
  its run first became Done (`workstreamDoneAt`), never its last patch. `carriersOf` recognises a Send Back follow-up
  by its stored link (`isAcceptanceFollowUpOf`, table `acceptance_follow_ups`), not by the task's description.

## Criteria that ask for a measurement

- `asksForMeasurement` (`packages/contracts/src/measured-proof.ts`, a closed pattern table) names a criterion that is
  met only by numbers. `readAcceptance` reads one the builder hasn't accepted as not met, whatever the judge said,
  unless this attempt's build report records it (`measurementOf`): a `Measurement: <criterion>` line, then `Values`
  (with a digit), `Method` and `Where`. `Not measured: <reason>` is not met with that reason. Either takes the
  ordinary unproven path below. The judge log records the judge's own answer (`measurements: null`).
- A criterion is 10db's to time (`ownedMeasureOf`) only where 10db can: words that bound the check itself or a phase
  of it (`gateBoundOf`, a closed table), and a landing that recorded such a check (`ownedScopeOf`). A local-delivery
  project with a gate reads its last local landing's gate check. A pull-request project reads its last pull request
  landing's, made of the required checks on the merged head (`delivery/pr-check.ts`: each check's name is a phase).
  A bound on the whole needs a record that timed the whole (`OwnedScope.whole`). Decisions:
  `decisions/2026-12-05-10db-measures-the-check-at-landing.md`,
  `decisions/2026-12-11-a-pull-request-landing-is-timed-by-its-required-checks.md`.
  Anything else stays on the lane path above. `readAcceptance` reads an owned one
  `unread` with `OWNED_MEASURE_NOTE`, so it never sends a run back and `isVerified` stays false; `unreadProvable`
  skips results carrying that note. `settleRun` writes one `atLanding` acceptance row per landing (`readAtLanding`):
  the last read copied with its `reviewFollows` and `sentBack`, each owned result replaced by `ownedMeasureMet` (met,
  not met, or unread with a setup-health note when the check, its duration, its phases or the phase is missing). Any
  measurement still open then (owned and not met, or lane-measured and unproven) puts one row for the run on the project's unproven
  card, listing every open check, and files no fix task. Unread raises nothing.
- The build, Review and QA briefings give that record's shape for such criteria (`briefing/prompts.ts`
  `measurementSection`), and the pull request shows what was recorded (`delivery/pr-measurements.ts`). It says
  "Measured by 10db at landing" only for what a finished run's newest acceptance row left to the landing.

## Criteria no lane can prove before the merge

- `deferredProof` (`packages/contracts/src/deferred-proof.ts`, a closed pattern table the agent skill's `create` warns from
  too) names two kinds: a criterion about the pull request's checks ("green on its pull request"), which 10db reads
  from the pull request, and one about later runs or a later measurement ("over the next ~300 CI runs", before/after
  live or production numbers; a plain before/after is one a lane measures). `unprovenResults` never counts either, so neither is sent back and neither is a card or a checklist step;
  `noteDeferredCriteria` posts one notice per criterion on the task (so it shows in Activity), dated for the later kind.
  It also notes a `DeferredProof.Unprovable` criterion, or one whose `standing` is `unprovable`, as "Recorded as
  unproven": never sent back, never asked.
- A timing under the "live run" cause (`isTiming`, `laneCanTime` in `hands.ts`) is taken by the lane, so it is sent back
  for proof like any other and never put on the QA checklist.
- A run with no commits raises no product-call card (`sendBackForAcceptance` checks its `commitShas`); its
  acceptance is still read, and the failed run's `nothing_built` card says nothing was built and why.

## In the runner

- The pass (spec `~/Agents/notes/10db/specs/2026-11-25-acceptance-checks-each-criterion-design.md`; `acceptance/`). After the last Implement step's gate passes (never a no-gate project outside the Linear loop, whose runs `finishWithoutGate` reads as the gate path does; never a plan with a `fixedPlan` step), `acceptanceAfter` asks the Acceptance decisions about the task's criteria outside the write (it asks `judge.ready` before any git work, and its calls end on a stop but not on a pause: `Control.acceptAbort`; a read a stop cut short leaves the run Verifying, so the gate and the check run again). `sendBackForAcceptance`, inside the step-ending write, records one `acceptance` evidence row and moves by `acceptanceMove`: a criterion not met goes back to the implement step that just ended while `atRoundLimit(step.acceptanceSentBack, reviewRounds)` allows, as `fix` with `providerSessionId` (and `fixFresh: Pending`) when the rigor's `fixBy` is resumed and the step has a session, else fresh one rung up, with `step.changed` `sentBackBy: 'acceptance'` and no `attempt` counted; at the limit, or with an unclear criterion and no Review, the run goes on with no card; only a `product_call` criterion raises `raiseProductCallCard`, which the run never waits on (`settle` and recovery skip it). Only an acceptance row with `detail.sentBack` is fix evidence (`outstandingFixEvidence`). A resumed `fix` is kept through a crash, another account or a model change as a fresh one (`nextActionAfterCrash`, `nextActionOnAnotherAccount`, `reviseAfterModelDrift`); `withFreshFixEscalated` steps a fresh `fix` up only for an acceptance send-back (a later gate failure's fix is escalated once, by the gate). A retry clears `acceptanceSentBack` and drops a kept fix's session. A Review's first round is told the unclear criteria of its own implement step's pass.

## What the card says

- The card raised at the gate is the product-call card (`raiseProductCallCard`): kind `acceptance`, category `product`, declared Product and Taste, titled "Your call: <task>", worded "10db can't tell whether this is done without a call of yours:" with one line per call (`foundNote`), and closing "Say it is right as it is, that it is not needed, or what to change." Its detail lists only the calls, so Accept and Drop reach nothing else. A workstream has one live card; a second pass updates it. Its answers are the stored acceptance ones (Accept counts through `acceptedCriteria`, Drop takes the criteria off the task, Send Back files a follow-up), and the run lands whichever way it is left.
- Cards raised before this stay answerable. Each open criterion on one is shown with what was found (`foundNote`; the notes in `read.ts` are plain sentences, and the older stored fallbacks are reworded when shown). `resolveCoveredFindingCards` (`delivery/stale-cards.ts`) closes the card only when a task made after it carries every open criterion word for word.
- A run with no commits that review rejected at the limit fails as `nothing_built` (`runner/built-nothing.ts`, `decisions/2026-11-30-a-run-that-built-nothing-never-ends-done.md`). An acceptance card raised before the review stays open until the builder answers it or a later task carries its criteria.
