# recovery

Startup recovery (`recover.ts`) runs once, before the scheduler. Its rules for what a restart costs a run are in
`docs/architecture/decisions/2026-11-26-a-freeze-kill-is-not-a-crash-of-every-run.md`:

- A run is charged one recovery attempt only after an unclean restart that was not the app's freeze kill
  (`frozenKill`, read from `daemon.frozen-kill` by `daemon/frozen-kill.ts`), and only if it was past STARTING.
- `recovery.starting_at_unclean_restart` (an app setting) names the runs that were STARTING at the last unclean
  restart. A run found STARTING again at the next one is held with one card (`inbox/start-hold-card.ts`); a clean
  shutdown clears the list. `startTask` closes the card when it queues the held run again.
- A HELD run with next action `held` (it ended holding only its branch) is kept and charged no attempt. Its card is
  raised again when it was closed for any reason, an answer whose carry never wrote its run included (a withdrawn one-way-door question becomes a held card naming it), and
  `yieldClaimsWhileWaiting` runs again since the restart may have found its tree clean.
- A run left in `WAITING_HUMAN` by an earlier daemon is upgraded at start, in one write before any other path reads it (`upgradeWaitingRun`): with an open `question` card it becomes `held` (`one_way_door`) on that card, taking the provider session from its `answer` or `resume`; `builder_review` and `plan_approval` become `HELD` keeping their action and card (raised again when closed); a pass page and `base_red` are left; any other action is left to its owner with one warn log. Claims go through `yieldClaimsWhileWaiting`, so uncommitted files stay the run's.
- A run whose task is Cancelled, or was done by another pull request (`doneByPr`), is ended CANCELLED at start-up, before any card or requeue (`cancelWorkstreamIn`; `report.cancelled` names it), since a shutdown stop that raced the cancel must not bring it back. Its claims are released as a builder's cancel releases them: a lane-branch run keeps them until the park sweep has its files out of Your folder.
