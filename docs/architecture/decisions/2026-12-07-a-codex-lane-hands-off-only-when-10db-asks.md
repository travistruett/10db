# A Codex lane hands off only when 10db asks

- **Date:** 2026-12-07
- **Amends:** `2026-11-07-a-handoff-nobody-asked-for-ends-a-finished-step.md` (a Codex session's unasked handoff
  is no longer written at all)

## Decision

- `write_handoff` from a live Codex session that 10db has not asked to hand off is refused as a result
  (`handoffId: null`), writes no row and keeps nothing under its `opId` (`mcp/tools.ts`). 10db has asked when the
  runner's `LiveSession.handoffCause` is anything but `unasked`: its context or account nudge, a band checkpoint, a
  kept context, a compaction, a merge it asked for, or a tool's answer that called `McpDeps.askedToHandOff`
  (`request_claim` parked or giving way, `wait_on_prerequisite` while the task waits).
- The refusal says what to do by why the session wanted to stop: keep working; end the turn when the step is
  done; `wait_on_prerequisite` when another task's work must land; `ask_human` with `oneWayDoor` and then
  `report_blocked` when only the builder can unblock it; `record_evidence` for a check that can't run.
- No answer of 10db's tells a session to hand off unless it also marks the handoff asked. `report_blocked`'s
  "nothing was skipped" refusal and the `wait_on_prerequisite` answers for a branch or commit no task owns name
  `ask_human` with `oneWayDoor` then `report_blocked`, not a handoff.
- A Claude session's unasked handoff is written as before, and the runner decides whether it stands
  (`handoffStands`). A handoff from a session the runner no longer holds is written for either provider.
- The Codex briefing (`CODEX_HAND_OFF_RULE`), the tool description and the handoff skill say the same.

## Why

Over one day Codex lanes wrote 55 handoffs nobody asked for, at 11% to 35% of their context; Claude lanes wrote
none beside 85 asked ones. Read one by one: 18 were a checkpoint in the middle of work that was going fine, 16
followed a command that failed, hung or was skipped, 18 were blocked on something no session could do (a
prerequisite with no task, a base that lacked a commit, a merge the lane can't run), and 3 waited on a question.
None was near its context line and none believed 10db had asked. Each one ended a session that knew the work and
started one that had to read it again, and two runs failed as `handoff_loop` after four in a row.

At least six of the blocked ones were following 10db: `report_blocked` answered "finish the step or hand off",
and `wait_on_prerequisite` answered "say in your handoff what is missing". A fresh session can do no more about
either, so those loop by construction.

Wording alone was tried twice (the Codex hand-off rule, then stripping the skill's description) and reduced the
count without ending it: the tool was still offered "when you must stop with work left", which a model reads as
any pause. A refusal in the tool's answer is the one place the model reads at the moment it decides.

Refusing for every provider was turned down for now. Claude lanes don't do this, and their rare unasked handoff
with work left is the case the earlier decision keeps. If Claude lanes start, the provider check is one
condition to drop.

## Cost

A Codex session that is refused and has no tool that fits ends its turn, which ends the step: the gate and
review then judge what it left, where before a fresh session got three more tries.
