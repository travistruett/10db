# apps/daemon/src/stalls

The watchdog (`decisions/2026-11-25-queue-waits-live-in-the-scheduler.md`).

- `thresholds.ts` holds every threshold (`STALL`) and the queued waits that never count by time
  (`UNCOUNTED_WAITS`, which includes a claim or dependency wait that can still end: waiting one's turn behind
  live work is not stuck, `decisions/2026-11-26-a-run-waiting-its-turn-behind-live-work-is-not-stuck.md`).
  Change them there only.
- `rules.ts` is pure: `findStalls` reads the queued runs with their waits, the active runs, the open, shipping
  and cutting batches with the latest run of each of their tasks, and the `since` of each open card. A batch
  stall replaces its members' run stalls. Its test is the rule table.
- `restart-rule.ts` is pure: `stallMove` says what to do about a stall, in order: the Stuck card (the rule is set to
  ask, or the stall is not an active run's), wait (a restart of the run is in flight), restart (never restarted,
  stop not hung, recovery attempts left), else out of moves, filing a defect only when a `StallFault` is set. Its
  test is the rule table.
- `sweep.ts` reads the active projects every minute (`STALL.sweepMs`, on the injected clock) and writes only
  Stuck cards: one `flagCard` refresh per stall whose card is missing or says something else
  (`fingerprint`), then `resolveStaleCards` for the `stall_cleared` cards whose stall is gone. A queued run with
  no wait yet (the first tick after a start has not run) is skipped, and its card, and its batch's, kept.
- A batch with an open copy-landing wait card (`hasOpenWaitCard`: dirty folder, off base, locked index, moving
  base) is left out of the batch stalls: that card names the cause, and a Stuck card already open for it closes
  with `STALL_NAMED_REASON`. A batch Stuck card's first answer is Keep Waiting, which loses no work: it writes
  `stall_kept:<key>` and the sweep skips that batch for one `batchMovingMs`, so the closed card is not raised again
  at the next look. The sweep writes the same setting at each look while a wait card is open, so the quiet period
  starts over when the wait card closes instead of counting the time behind it.
- A queued or paused run of an open task whose prerequisite failed, with the prerequisite's failure card open,
  raises no Stuck card and feeds no batch Stuck card. `sweep.ts` reads them from the store
  (`endedPrerequisites`, not the scheduler's wait, so a restart or a paused account changes nothing), takes
  them out of the queued runs before `findStalls`, and lists each on that failure card in one write (`causeFor`:
  "Holding up: N tasks"). Each open failure card with lines then gets `pruneCause` with the runs still
  waiting, so a line goes when its task stops waiting. A repeat writes nothing. An open Stuck card of such a
  run closes with `STALL_ATTACHED_REASON`. If the failure card closes, the next sweep raises one
  ended-prerequisite card for what still waits on it (`settlePrerequisiteCards`). On the failure card, `createStallCardAnswers` handles Retry Dependency (retries
  its run; a failed card that has its own Retry offers only that one), Drop Dependency (`dropPrerequisite`, wired in `start.ts` with the `waits-on` cards withdrawn in the
  same write) and Cancel Waiting Tasks (`waitingChain`, deepest first).
- A wait cycle through a batch is one card (`dependencyWaits` `cycle`, set on one run of the knot). Its Drop
  Dependency and Cancel Blocking Run act on that step alone; a batch stall that folds the run keeps both
  (`decisions/2026-12-07-a-wait-cycle-through-any-batch-is-one-stuck-card.md`).
- A prerequisite with no open failure card (cancelled, unmerged, or its card closed) gets its own card:
  `settlePrerequisiteCards` (`prerequisite-cards.ts`) rewrites the lines from the store and closes the card when
  nothing waits, in each sweep and, for a cancelled run, at once (`start.ts`). It returns the runs it lists, which
  the sweep keeps out of `findStalls`; the sweep never closes those `prerequisite-ended:` cards itself. Retry
  Dependency there retries the failed run, or starts the cancelled prerequisite (`startPrerequisite`).
- Silence is counted from `countFrom` at the earliest: the later of the sweep's creation (the daemon's start,
  so a resumed run is not blamed for the time the daemon was down) and the last sweep that found
  `admission.held()` (load, low disk or an update's drain), so a STARTING run waiting for the hold to clear is
  not flagged the moment its session launches. The lane cap needs no entry: a queued run waiting for a lane is
  an uncounted wait.
- A run whose gate process (`gate_pid`) is alive is not idle while the gate is within its own timeout
  (the longest `gateTimeoutFor` among the project's gate, changed-check and pre-check commands, since the runner
  gives each step check the limit of its own command), counted from its newest log's start (`logs/gate/<run id>-*.log`, `live-gate.ts`), whether
  or not the log grows: a project's gate may log elsewhere and print one line at the end. A gate past its
  timeout no longer counts, so a gate that hangs is still stuck; its card names the limit as fixed text.
- A verifying run waiting for a gate slot or its batch's gate turn has a `QueueWaitKind.Gate` wait (the runner
  tells `QueueWaits.gateSlot`/`gateTurn`/`endGate`), shown on the run and uncounted like a lane wait.
- `card.ts` builds the card (Ask, high, a condition card folded by its key) and its answers. The body names the time
  the item stopped ("since …", in the Mac's own time), never a duration: the card is rewritten only when its
  fingerprint changes, so a duration would go stale. The answers act;
  the sweep never cancels, retries or abandons.
- A stalled active run is restarted instead of carded when `stallMove` says so (`Runner.restartStalled`; the Stuck run
  rule is not set to ask). The sweep calls it without waiting, and keeps any open Stuck card for the run: the runner
  marks the restart in flight before it returns, so the next sweep waits. A stop that outlasts
  `STALL_STOP_DEADLINE_MS` (or a restart that throws) is marked in the record (`markHung`) and raises the Out of
  Moves card in the same write, so every stall ends in a notice or a card.
- `out_of_moves` (`out-of-moves.ts`) raises one Out of Moves card in one write (`stallOutOfMovesCard`, `card.ts`): the
  Stuck card's `detail[STALL_CARD]`, `foldKey` and `stall_cleared` closing, with `OutOfMovesKind.Stall`'s answers.
  When `stallMove` says `fileDefect` (a `StallFault`: never started, no lane, gate past its limit, stop hung) and the
  record has no `defectTaskId`, `fileDefect` files `stall:<fault>:<state>` first and `markDefect` records it; the card
  names that task, or says the report could not be filed (no 10db project, or an open task already has the signature).
  A run that stalled again (the `Again` case) is a status first (`decidedByRule`, one Activity notice, no push) whose
  escalation (`outOfMovesEscalation`, `STALL.againEscalatesMs`, 15 minutes) makes it this ask in place if the same
  stall is still there; the sweep's `stall_cleared` closes it first when the run moves. The other two cases are asks
  at once.
  The case (stop hung, stalled again, no attempts left) is read from the record; "what it holds" is fixed text, and
  both are in the fingerprint, so the sweep rewrites the card only when it changes. A fault of `StopHung` wins over
  the others once the record has `stopHungAt`. The card's answers: Spend More Attempts and Change the Task (a note is
  required) call `Runner.restartStalled`, whose write replaces the record; Cancel the Run (stored Drop It) cancels the run. The inbox hook is
  synchronous, so the card closes with the answer. The answer then calls `StallSweep.restarting`, so the next look
  raises a status card (`StallOutOfMovesReason.Restarting`, no escalation) for as long as the stop is in flight; a stop
  that hangs again calls `StallSweep.stopHung`, which marks the record and sweeps, turning it into the ask again.
  The run therefore never has no card between the answer and the re-raise. `restart-record.ts` holds the per-run record in
  `app_settings` (`stall_restarts`) and `forgetEndedRestarts` drops a terminal run's; `notices.ts` posts the
  restart's notice (rule `stuck-run`, undo `final`). The sweep writes a restart record and a card, never a requeue
  itself: the runner does that, in one write with the record and notice.
- A queued run waiting on a task held on its branch (`dependencyWaits` `heldOn`) raises no Stuck card: the sweep
  lists it on the held run's one card through `planAttach`, as it lists a run waiting on a failed task, without the
  cause answers (a held card has its own), and takes it off when the wait ends. The scheduler's wait line names the
  card and is not endless.
