# A session keeps a tool a card or an approved call can run

- **Date:** 2026-11-30
- **Amends:** `decisions/2026-11-29-lanes-start-without-the-tools-and-skills-they-cannot-use.md`

## Decision

`laneRefusedTools` lists a built-in only where no call to it could run in that session. The read-only
step's list (Edit, Write, MultiEdit, NotebookEdit, EnterPlanMode, ExitPlanMode) is unchanged: the guard
refuses each there. The tools the guard sends to a card (Workflow, SendMessage and ListAgents on every step,
WebSearch and WebFetch while Web is off) are left out only when both are true:

- nobody answers the session's cards (`TrustPolicy.attended` is false, which holds for every lane), and
- the builder has approved no skipped call of that tool for the task (`approvedSkipsForTask`).

A Workbench pass, where the builder answers cards, keeps the card tools. A lane keeps the tool of a skipped
call the builder approved, so that call runs when the lane starts again.

## Why

- The amended decision left out every tool the guard never allows on its own word. A card someone answers can
  still let a call run, and so can a skipped call the builder approved by Run these now: the guard lets that
  exact call through by its key on every judge. Leaving its tool out took away a tool the session could use,
  against the acceptance criterion that every tool a lane called is still offered to its role.
- A lane is never attended, so lanes keep the measured saving: no card is ever shown in one, and a call
  the builder did not approve is skipped there before it reaches the broker's stored rules.
- `guard/pre-tool-use.test.ts` holds the rule: for each listed name, attended or not, the guard's answer
  (and an unattended lane's answer to it with no approved call) is a refusal. `permissions/rules.test.ts`
  pins the attended and approved cases.
- Passing in the builder's stored rules was turned down: a stored rule is read only by the broker, after the
  guard. An unattended lane skips a card tool before the broker sees it, and an attended session already
  keeps every card tool.
