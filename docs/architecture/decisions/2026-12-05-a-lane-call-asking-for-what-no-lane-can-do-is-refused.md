# A lane call asking for what no lane can do is refused at the tool

- **Date:** 2026-12-05
- **Amends:** `2026-11-27-a-lanes-proposal-is-routed-by-rule.md`,
  `2026-11-28-a-run-blocked-on-a-prerequisite-waits-as-a-queued-run-behind-a-dependency.md`

## Decision

A lane's `propose` (a new-task prerequisite), `wait_on_prerequisite` and `report_blocked` are refused at once,
with the reason and what covers it, when the text the lane wrote asks for something no lane or task can do:

- a review by another model (OtherModel),
- running or waiting for the full gate (FullGate),
- asking the builder (Builder; `report_blocked` is never refused for it, since a step may be blocked on them).

Only the lane's own words are read: `title` and `body`, `why`, `reason`, never the named task's text.

- The judge decides first (`JudgeDecision.CapabilityGap`, the Efficient tier, as `proposal_match`). A phrase table
  (`mcp/capability-gaps.ts`) only finds the candidates and is the floor when no judge runs. `propose` and
  `wait_on_prerequisite` are refused on the judge's yes or on the table alone; `report_blocked` only on the
  judge's yes, so with no judge a step that is really blocked still stops.
- The refusal claims only what is true of the run: whether a Review step is planned and on which model, and
  whether the session can dispatch its own subagents.
- Each refusal posts one task notice (`capability-refused:<task>:<gap>`), which is how a false one shows up, and
  records no tool op, so a replayed call is judged again.
- The briefing says the same in one line.

## Why

Step 3 filed "obtain the required Fable review" as a prerequisite. A Codex lane failed it in six minutes and the
step then waited until a rescue by hand; on 12-03 eight runs failed "stopped and reported it was blocked". The
refusal routes 10db's own tools, as `refuseBaseReconciliation` does: it is 10db's coordination, not one of the
hard limits a judge guards, so the root rule that a judge decides, not a rulebook, is kept by putting the judge
first.
