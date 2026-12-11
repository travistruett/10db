# apps/daemon/src/scheduler

- Every `continue` in `launchQueued` that passes over a queued run records why in `opts.waits`
  (`queue-waits.ts`), with the words in `queueWait`. A new reason to pass over a run records a wait too, and a
  wait that can never end sets `endless`. An endless wait wins over whichever check passed the run over first:
  `found` asks `endlessWait` (an ended or self-waiting dependency, one waiting for a batch to ship or land that waits for this task, `waitsForThis`, an ended batch, a claim a finished run holds)
  before it records a wait that can end, so full lanes or a busy Mac never hide it. A new endless reason is
  added to `endlessWait` too. An ended dependency with an open card (`TickReads.carded`: its failure card or its
  ended-prerequisite card) is not `endless`: it waits for the builder's answer there. A run whose runner is still unwinding keeps the wait it had. The
  existing notices stay as they were; the Board shows the wait only where there is no notice. A verifying
  run's wait for a gate slot or its batch's gate turn is kept there too, apart from the queued runs' waits so
  `retain` never forgets it: the runner records it (`gateSlot`, `gateTurn`) and ends it (`endGate`), and a wait
  that begins and ends between two flushes emits nothing.

- The line is `queueOrder` with Run Next first, then the work the builder watches: a pass's pages, its copy's
  setup task (`QueuedTask.setsUpPass`) and an onboarding repair (`QueuedTask.repairsProject`), so a freed lane
  goes to them before the background queue. That work also takes a lane over the daemon-wide cap
  (`roomForLane`: a copy setup, a repair, or a pass's first running lane), and a copy setup or repair is left
  out of its project's `maxLanes`, so the builder never waits on background runs; the account's and the pass's
  caps still hold (`decisions/2026-12-02-work-the-builder-watches-takes-a-lane-over-the-machine-cap.md`,
  `decisions/2026-12-11-an-onboarding-repair-takes-a-lane-over-the-machine-cap.md`).
- A tick reads the queued runs in a fixed number of queries however many are queued: the per-run checks in
  `launchLine`, `endlessWait` and `branchSnapshot` take the run's row, task, project, account and batch, who
  holds a claim, the deadlock records and the dependency waits from `TickReads` (`tick-reads.ts`), never from
  `getTask`, `getProject`, `getBatch`, `claimConflict` or `dependencyWaits` per run. A new check that needs
  something per run adds it to `TickReads` (one query for all runs, or one read kept for the tick). What a launch
  writes (claims, turns) is read again afterwards through `reads.launched()`. `scheduler.test.ts` counts the
  statements of a tick with two runs waiting against ten, so a per-run read fails it. Dependency waits are the
  exception: a queued task that has dependencies reads them once for the tick.
- A checked run (`selfStarted`: one 10db filed and started itself) of a project at its daily ceiling stays Queued with
  `queueWait.ceiling()` each tick, after the account checks and before the lane room check, and is named on the project's one
  ceiling card. A run the builder or their agent started is never looked at, even after a stall, crash or recovery restart (`decisions/2026-12-01-the-daily-ceiling-counts-only-runs-10db-started-by-itself.md`). It launches once the day's allowance rises (Carry On Today wakes
  the scheduler) or the local day changes. See `accounts/auto-ceiling.ts`.
- A run waiting to run holds no claim a running run waits for. After its launches, `launchQueued` calls
  `freeAwaitedClaims`: each claim a live `request_claim` wait names (`opts.awaitedClaims`,
  `ClaimWaits.awaitedClaims`) whose holder is `Queued` or `PausedLimit`, did not launch this tick and is not
  running is released from it in one write, with `recordTaken` and a claim-wait notice on the holder. When the
  holder's task areas include a claim the waiter holds (a cycle), one Inbox notice names both runs and the claim.
  The holder takes its claims again at its next launch. A run parked on a claim (`mcp/claim-parks.ts`) asks for
  that claim with its task's areas (`TickReads.parks`), so it launches only once the claim frees, holding it; the
  launch write calls `clearParks`, and a park past `CLAIM_PARK_REPORT_MS` (an hour) posts one Inbox line naming
  the runs and the claim.
- A lane run's claims cover its files in Your folder, so a lane run that is not running and holds claims owes a park
  (`owed-park.ts` `owedPark`: database only; reasons failed, cancelled, prerequisite, claim_wait, yield, taken, held; a run that ended holding only its
  branch with `held` or `plan_approval` owes `held` when a waiter needs Your folder, and one with `builder_review`
  is never parked). After
  each tick's launches the park sweep (`createParkSweep`) collects the holders waiting runs need (`awaitedClaims`
  and this tick's claim conflicts) and starts `parkLane` for each owed run in the background under the task's
  `keptWork.parking` gate, which holds the task's launches until the park ends. A `held` park keeps its claims and is
  tried again after `PARK_RETRY_MS`; memory holds only parks in flight and that time. A lane holder is never
  released by `freeAwaitedClaims` or `tryAcquire`; the sweep owes it `taken` or `yield`. A holder whose next action
  is `verify` is skipped
  (`decisions/2026-12-02-a-lane-holds-its-claims-while-its-work-is-in-the-folder.md`). A claim wait on a failed
  holder names the run and its open failed card (`TickReads.holderCard`, `failedHolderWords`) and is not `endless`;
  with no card it stays endless.
- The missing-worktree and wrong-branch checks and the per-tick branch snapshot run for every queued batch that has a worktree, on any delivery, read from the batch; a pull-request project's shared batch is checked in the project folder as before. So a local project's separate copy never launches in Your folder.
- The snapshot also reads the checkout of every batch that failed `wrong_branch` (`listBatchesFailedOffBranch`,
  which leaves out a pass's and an archived project's, since archiving leaves a failed batch alone), and `onBranchRestored` fires once when it is on the batch's branch, again only after
  it is seen off it. `delivery/branch-ready.ts` `resumeRestoredBatch` closes the cards and retries, but never
  ships past a failed run or only-cancelled work, and switches no branch
  (`decisions/2026-12-04-a-blocked-task-says-why-and-a-returned-branch-resumes-its-batch.md`).
- A pass's page launches only while the pass's checkout (`passCheckout`: its copy, else Your folder) names the pass's branch; the tick's branch snapshot and the pass's folder card read that checkout.
- A run whose last sessions ended before any prompt (`crashed:unsent`, `refused:unsent`) is held until `startWait` says (1, 5, then 15 minutes; `TickReads.startsAfter`); Run Next skips it. The runner requeues it without charging recovery attempts (`waitToStartAgain`). `decisions/2026-11-30-a-start-that-sent-no-prompt-waits-and-is-not-charged.md`.
- A launch asks for the task's areas, the claims it was parked on and the claims of its saved work
  (`QueuedTask.keptClaims`). A holder that is a Failed or Cancelled run of the asker's own task, with no park of the
  task in flight (`gate.isParking`), is ignored by `claimConflict`, `endlessWait` and `reportLongParks`; the launch
  write releases that run's claims and acquires in one write, and a refusal rolls it back (`TakeOverRefusedError`).
  So a new start of a task is never locked out by its own old run, whether its park was held or never ran.
- The park sweep also takes out the files of an idle lane run that holds no claims, which owes no park: once per
  retry wait per project, `runner/lane-stranded.ts` `sweepStrandedLanes` records the lane tip as the task's kept work
  and puts each changed file equal to it back to the base
  (`decisions/2026-12-02-an-idle-run-with-no-claims-leaves-no-files-in-the-folder.md`).
- The park sweep remembers why each park last kept its claims (`ParkSweep.held`); a waiter's claim wait line then reads
  "whose work can't leave Your folder: <why>" and is not endless, since the sweep retries every 5 minutes.
- A run in the project's own folder (no batch worktree, no pass, not a pass's setup task) asks for `FOLDER_CLAIM`
  first in `claimAskOf`, so one task's work is in the folder at a time and a second waits "in Your Folder"; it is a
  claim, so the wait, takeover, recovery and park paths carry it (`decisions/2026-12-02-one-task-at-a-time-works-in-the-shared-folder.md`).
  The run a held gate waits on takes no turn behind a gate-held holder (`joinsHeldFolder`;
  `decisions/2026-12-07-the-run-a-held-gate-waits-on-works-in-your-folder-beside-it.md`).
- `owedPark` and the folder claim: a `WAITING_HUMAN` lane run (a pass page or a run held on a red base) with no session or lease owes `taken` only when a waiter
  needs its folder claim (an area alone changes nothing), so its answer card stays open and its answer queues it for
  its turn; a `QUEUED` run owes nothing for the folder claim, since its steps run inside its turn.
- An answer that arrives while a waiting run's park is in flight ends the park `not_owed` after the files moved; the
  run keeps the folder and its start puts the work back. A waiting run with no lane branch gives up only its folder
  claim (`yieldFolderWhileWaiting`, from the park sweep when a waiter needs it, and at recovery) when its claims are clean.

- **Criteria marks at admission.** On a run's first launch (`stepIndex` 0, next action `start`) the launch's write checks the task's criterion marks against what the project can do now (`reviseMarks`; `acceptance/criterion-marks.ts` `revalidateMarks`): `TickReads.verifierCaps` gives `pullRequestChecks` from the project's delivery and `judgeReady` from `SchedulerOptions.judgeReady`, which `daemon/start.ts` wires to `judge.ready('criteria_kind', { projectId })` (the scheduler never imports `judge/`; `branchSnapshot` awaits it once for each project with a first launch, so the launch itself stays synchronous). Marks that changed are written and listed in one task notice (`criteria-marks:<taskId>`, info). When the judge is ready and a criterion is still "not classified yet", `askCriteriaAgain` (sizing's `askAgain`) asks it after the write. A failure is logged and never stops the launch.
- `queueWait.account('unreachable')` ("for its account, which 10db can't reach; it checks again every few minutes") replaces 'blocked' and 'unable to start sessions' while `AccountRuntime.pauseOf(account)` is an `Outage` pause (`accounts/outage-breaker.ts`).
<<<<<<< 0179559028eedb8730c3e45e0147906661fef0a7
- **The lane pull** (`lane-pull.ts`, `decisions/2026-12-07-free-lanes-pull-the-next-ready-task.md`): `SchedulerOptions.pull` runs it inside each tick that did not stop, after `launchQueued`, so it never overlaps itself; `patchProject` asks for a tick when Auto-start is on and its fields change. It starts at most one task a pass (or one judged pair, below), for a project with `autoStart` on, chosen by `picker/pull.ts` `nextToPull` in Board order. It never starts a task in Your folder: `nextToPull` skips one set there, and `leftForBuilder` places a copy task Start would run there all the same (`folderBound`: a local project's unfit copy, or a landing whose open batch works in the folder) with the reason and passes it over; a queued pulled copy that turns unfit is left by `divertUnfit` in `delivery/start.ts`. Close the folder here too when a start gains another way into it. Every check that holds a project back only returns: none writes, and none calls `AccountRuntime.blocked`, which raises cards. The one card it raises is the daily limit's (`inbox/auto-start-card.ts`, one per project per day). A pulled run carries `pulledAt` beside `selfStarted`, which also marks gate and CI fixes, so count and show pulls by `pulledAt` only. The `tried` set is memory, cleared while the switch is off: a refused start or a join that wrote no run would otherwise be tried every tick. A new reason to skip a project goes in `canTake`, and must not write. Its queued check holds a project only for a queued run that waits for a lane (`waitsForLane` over `listQueuedProjectRuns`, which leaves out a pass's pages): a run with an unmet dependency, a parked task or an endless wait, or one that waits for a claim or its turn behind a run that is `WAITING_HUMAN`, `HELD` or `FAILED` (read from `QueueWaits`, which the tick records just before the pull), holds nothing, so one stuck task never idles the project's other lanes. A run the pull started that has not launched (`pulledUnstarted`) always holds, so no second task is pulled behind it; keep that guard when adding a wait that holds nothing. A task Start would refuse for a cause that clears by itself (a dependency whose pull request the PR watch has not read as merged, `awaitsMergedDependency`) is passed over in `notStartable`, never tried, so it is pulled once that changes. An open refused-start card holds the project only when its cause would refuse any task: a card marked `START_REFUSED_OF_THESE_TASKS` (`CardText.ofTheseTasks`) holds nothing.
- **A judged pair** (`LanePullDeps.together`,
  `decisions/2026-12-11-the-judge-puts-two-ready-tasks-in-one-pull-request-at-auto-start.md`): the tick stays
  synchronous, so the pull asks off it, leaves that project alone while the question is pending, and the answer wakes a
  tick. The answer applies only while the same task is still next and the partner still passes `partnerFor`; a yes that
  is dropped is recorded `stopped` (`unused`). `stop()` ends the questions before the database closes.
||||||| 697dcb37a
- **The lane pull** (`lane-pull.ts`, `decisions/2026-12-07-free-lanes-pull-the-next-ready-task.md`): `SchedulerOptions.pull` runs it inside each tick that did not stop, after `launchQueued`, so it never overlaps itself; `patchProject` asks for a tick when Auto-start is on and its fields change. It starts at most one task a pass, for a project with `autoStart` on, chosen by `picker/pull.ts` `nextToPull` in Board order. It never starts a task in Your folder: `nextToPull` skips one set there, and `leftForBuilder` places a copy task Start would run there all the same (`folderBound`: a local project's unfit copy, or a landing whose open batch works in the folder) with the reason and passes it over; a queued pulled copy that turns unfit is left by `divertUnfit` in `delivery/start.ts`. Close the folder here too when a start gains another way into it. Every check that holds a project back only returns: none writes, and none calls `AccountRuntime.blocked`, which raises cards. The one card it raises is the daily limit's (`inbox/auto-start-card.ts`, one per project per day). A pulled run carries `pulledAt` beside `selfStarted`, which also marks gate and CI fixes, so count and show pulls by `pulledAt` only. The `tried` set is memory, cleared while the switch is off: a refused start or a join that wrote no run would otherwise be tried every tick. A new reason to skip a project goes in `canTake`, and must not write. Its queued check holds a project only for a queued run that waits for a lane (`waitsForLane` over `listQueuedProjectRuns`, which leaves out a pass's pages): a run with an unmet dependency, a parked task or an endless wait, or one that waits for a claim or its turn behind a run that is `WAITING_HUMAN`, `HELD` or `FAILED` (read from `QueueWaits`, which the tick records just before the pull), holds nothing, so one stuck task never idles the project's other lanes. A run the pull started that has not launched (`pulledUnstarted`) always holds, so no second task is pulled behind it; keep that guard when adding a wait that holds nothing. A task Start would refuse for a cause that clears by itself (a dependency whose pull request the PR watch has not read as merged, `awaitsMergedDependency`) is passed over in `notStartable`, never tried, so it is pulled once that changes. An open refused-start card holds the project only when its cause would refuse any task: a card marked `START_REFUSED_OF_THESE_TASKS` (`CardText.ofTheseTasks`) holds nothing.
=======
- **The lane pull** (`lane-pull.ts`, `decisions/2026-12-07-free-lanes-pull-the-next-ready-task.md`): `SchedulerOptions.pull` runs it inside each tick that did not stop, after `launchQueued`, so it never overlaps itself; `patchProject` asks for a tick when Auto-start is on and its fields change. It starts at most one task a pass, for a project with `autoStart` on, chosen by `picker/pull.ts` `nextToPull` in Board order. It never starts a task in Your folder: `nextToPull` skips one set there, and `leftForBuilder` places a copy task Start would run there all the same (`folderBound`: a local project's unfit copy, or a landing whose open batch works in the folder) with the reason and passes it over; a queued pulled copy that turns unfit is left by `divertUnfit` in `delivery/start.ts`. Close the folder here too when a start gains another way into it. Every check that holds a project back only returns: none writes, and none calls `AccountRuntime.blocked`, which raises cards. The one card it raises is the daily limit's (`inbox/auto-start-card.ts`, one per project per day). A pulled run carries `pulledAt` beside `selfStarted`, which also marks gate and CI fixes, so count and show pulls by `pulledAt` only. The `tried` set is memory, cleared while the switch is off: a refused start or a join that wrote no run would otherwise be tried every tick. A new reason to skip a project goes in `canTake`, and must not write. Its queued check holds a project only for a queued run that waits for a lane (`waitsForLane` over `listQueuedProjectRuns`, which leaves out a pass's pages): a run with an unmet dependency, a parked task, a batch held for a merge or an endless wait, or one that waits for a claim or its turn behind a run that is `WAITING_HUMAN`, `HELD` or `FAILED` (read from `QueueWaits`, which the tick records just before the pull), holds nothing, so one stuck task never idles the project's other lanes. A run the pull started that has not launched (`pulledUnstarted`) always holds, so no second task is pulled behind it; keep that guard when adding a wait that holds nothing. A task Start would hold or refuse for a cause that clears by itself (a dependency whose pull request the PR watch has not read as merged, `awaitsMergedDependency`, or a shared task while Your folder's batch is held for a merge) is passed over in `notStartable`, never tried, so it is pulled once that changes (`decisions/2026-12-11-a-start-behind-an-unmerged-prerequisite-holds-its-batch-uncut.md`). An open refused-start card holds the project only when its cause would refuse any task: a card marked `START_REFUSED_OF_THESE_TASKS` (`CardText.ofTheseTasks`) holds nothing.
- **The pull asks Linear last.** `nextTask` consults `LanePullDeps.linearGate` (`linear/start-gate.ts`) after every
  other skip, so a task passed over for another reason costs no model run. `held` (its issue says plan first,
  or open issues block it) skips the task without adding it to `tried`, so it is pulled once its issue changes;
  `checking` ends the project's pick for this pass, so Board order holds while the issue is read. Only a task
  whose own `external` is Linear is checked; the builder's Start never asks.
>>>>>>> 62b702a8c6502d5efa078506f318a38ba576a252
