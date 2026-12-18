# A base no merge step can settle stops the run once, with a card

- **Date:** 2026-12-01
- **Amends:** `2026-11-30-a-claim-refused-for-a-base-conflict-sends-the-run-to-its-merge-step.md` (its "a conflict git
  can't lay out as markers stays a notice and the run carries on")
- **Amended by:** `decisions/2026-12-07-every-text-content-conflict-goes-to-a-session.md`, for a binary or oversized file

## Decision

- A file both sides added is laid out as git's markers for a session, like one both sides changed, when it is a text
  file of one kind on both sides (`resolveFile`, with `resolve.leaveMarkers`). A binary or oversized file, a file one
  side deleted and the other changed, a lockfile and a journal stay conflicts markers can't show.
- A batch's base update asked for by a session that can resolve conflicts (`BeforeGateOptions.inSession`) says what kept
  the base out in `held`, as the hazard's and a pull request's do.
- When a claim is refused for the base conflict and the in-session update still comes back `not_merged` with a
  `conflict` held, no merge step can settle it. `sendToMergeForClaim` fails the run once (`WorkstreamFailure.BaseNotMerged`)
  with a card that names the files and the builder's ways on: bring the base and the branch together in the batch's copy
  and Retry, or change the batch's base. The committed work stays on the branch.
- Nothing is provider-specific: the signal is the same MCP answer and base update on a Codex lane and a Claude lane.

## Why

A batch whose base added 24 files the branch also added (several `accounts/` and `methods/` modules) came back
`not_merged` at every update, because a both-added file was not "markable" and one unmarkable file keeps the whole merge
out. The run's claim was refused, `sendToMergeForClaim` returned false, and its handoff waited for a merge step that
never came, while implement and review rounds repeated with nothing built. Laying out what markers can show shrinks the
cases; a run that still can't be merged has no step that could help it, so it stops once and says so, rather than
looping at the cost of every round.
