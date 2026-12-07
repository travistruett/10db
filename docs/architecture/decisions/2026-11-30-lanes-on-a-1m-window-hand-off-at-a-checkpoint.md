# Lanes on a 1M window hand off at a checkpoint inside a band, and may keep their context once

- **Date:** 2026-11-30
- **Amends:** `decisions/2026-11-25-lanes-hand-off-at-300k-and-stop-at-400k.md`, for learning projects on a 1M-token
  window

## Decision

A project learns while its stored pair is still `handoffPct` 30 and `nudgePct` 40 (`learnsBand` in
`packages/contracts/src/handoff.ts`). A new workstream of such a project is written with the `control` arm. At a
session's first context reading it runs that arm's band when the project still learns, the window is at least 800k
tokens and the task is not a Workbench pass (`takesBand` in `apps/daemon/src/runner/band.ts`). Every other session
runs the percent rule of the amended decision, unchanged.

The control arm's lines are 300k soft, 380k firm and 400k stop. A briefed session's soft line sits at least 50k past
its first reading, and the other two lines are never below it.

- **Past soft** the lane gets no nudge until a checkpoint: a commit through 10db's commit tool that leaves nothing of
  the lane's uncommitted, or a plan-first build step recording its plan. Then it is told to call `write_handoff` and
  end its turn. A gate result and a review's `complete_step` are not checkpoints.
- **At firm**, or when a turn ends with that handoff unwritten, it is told to call `write_handoff` now. This nudge
  names `keep_context`.
- **`keep_context`** answers once per conversation, and only at firm. 10db stores the reason on the session
  (`sessions.keep_reason`), moves the workstream back to running and lets the lane go on. A resumed conversation
  stays kept.
- **At stop** the lane is told to hand off, whatever it answered.

An account-cause handoff runs the percent rule's nudges. The handoff note may name up to 12 files for the next
session to read first (`orientation.files`).

The loop that compares bands may later give new tasks other arms: `a` (200k, 300k, 400k) and `c` (400k, 450k, 500k).
Until it is built, every learning workstream runs `control`.

By provider: Claude lanes on a 1M window learn, on a Claude plan, through Bedrock or an API key alike. A smaller
window, which includes Codex's, keeps the percent rule.

## Why

- A handoff costs about 170k weighted tokens of re-orientation, so one in the middle of a unit of work is the most
  expensive place for it (`~/Agents/notes/10db/specs/2026-11-29-checkpoint-aware-handoffs-design.md`, §1).
- The firm line at 380k leaves 20k before the amended decision's 400k hard point, which still holds.
- Only a clean commit and a recorded plan are checkpoints: a gate runs after the session ends, a plain build step
  can't call `complete_step`, and a review that handed off after recording its result would be done again.
- One keep, offered only at firm, lets a lane hold a debugging thread without making keeping the default answer.
- A tuned pair is the builder's own choice, so it is never replaced by a band.

Turned down:

- Waiting for the loop to declare an arm before amending: the firm line, the checkpoint wait and `keep_context`
  change behaviour without it.
- A band for smaller windows now: its lines would collapse into each other there.
