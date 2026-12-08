# A gate's fix task works in the batch that waits for it

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-12-02-a-gate-failure-is-charged-to-whoever-caused-it.md` (rule 4's fix task in
  pull-request delivery, and what a ship gate does about unowned files)

## Decision

In pull-request delivery, a lane gate's fix task for files nobody owns joins the batch of the run that waits for
it. A task already filed for the same failure whose queued run has no batch is cancelled and queued again in that
batch. A run with no batch, or in a Workbench pass's batch, waits for no fix task: the failure is its own. Local
delivery files the task outside any batch, as before.

A ship gate's unowned files are fixed like the batch's own failure: `sendToFix` reopens the batch with one fix
task, counted against the batch's budget and its failure signature. The ship gate files no project fix task and
holds on none.

## Why

The scheduler launches no run outside a batch in pull-request delivery, so a gate held for such a fix task waited
for ever. The failing files are in Your Folder, on the batch's branch, so a fix in a branch or copy of its own
would not see them, and a second shared batch can't take the folder. A shipping batch takes no new run, so at ship
the batch is reopened. A ship gate meets unowned files only in the project's own folder, which only pull-request
delivery's batches ship from.

The fix is counted because an uncounted one could repeat: the fix run's step check need not be the ship's command,
so the ship could fail the same way after it. The costs: the lane gate's fix lands in the waiting batch's pull
request instead of one of its own, and a ship's fix task claims the batch's areas, so it asks for any other claim
the failing files need.

Turned down: letting a batch-less run launch in pull-request delivery (work with no batch has no branch to land
on); starting the fix as a batch or copy of its own; adding a run to a shipping batch.
