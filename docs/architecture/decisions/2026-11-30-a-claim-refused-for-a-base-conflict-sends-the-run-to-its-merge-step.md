# A claim refused for a base conflict sends the run to its merge step in its own copy

- **Date:** 2026-11-30
- **Amends:** `2026-11-01-a-session-resolves-the-conflicts-of-the-base-merge.md` (which sent a run to merge only from a
  gate)

## Decision

- The migrations hazard's base merge (`MigrationsBase.take`) answers `held` with the reason git kept the base out. A
  `conflict` is the one the task's own session can settle, so a run that meets it is sent to its merge step in the copy
  it names, with the conflicting paths (`nextAction: { kind: 'merge', base, paths }`, `sendToMerge`), and no gate runs:
  - A session whose `request_claim` was refused for it is told to commit and end its turn (no handoff is needed). When
    the session ends, as a handoff or as a finished step, the runner asks the base for the merge a task's verify gate
    asks (`BeforeGateOptions.inSession`, in the batch's turn) and sends the run to merge.
  - A run that holds the hazard from its start (its task names it among its areas) is sent before any session starts.
  - The merge session itself is never sent again for the markers it was sent to resolve. Its prompt tells it to ask for
    the hazard again once they are committed; the same call then finds the base in the branch and is granted.
- A conflict git can't lay out as markers (binary, a delete against a change) stays a notice on the batch with the
  claim held back, as before: the run carries on and asks the builder with `ask_human` if the migration is all that is
  left.
- A new-task proposal or follow-up that reads as work to bring the copy and its base together is refused while the
  batch's `base-conflict` notice stands (`baseConflictFilingRefusal`). Such a task runs in the project's checkout or a
  copy of its own and can't reach the batch's copy; the refusal names the route that does.
- Nothing here is provider-specific: the signal is an MCP tool answer and the send happens when the session ends, so a
  Codex lane and a Claude lane take the same path.

## Why

Three runs of one batch were refused the migrations hazard for a conflict with `origin/build`, each proposed a task
to reconcile it, and the one that ran did so in the shared checkout, could not reach the batch's copy and failed
acceptance three times while the run waited on it as a prerequisite. The merge step already existed for a gate; the
refused claim had no way to reach it. Ending the session and merging as a gate would is the same mechanism with
the session ended first, so no marker ever appears under a running session. The text check on a filing is a guard on
a known failure, not a rule about what a lane may file: it applies only while the conflict stands.
