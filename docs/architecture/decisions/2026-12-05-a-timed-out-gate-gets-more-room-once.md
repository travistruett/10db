# A gate that timed out gets more room, once

- **Date:** 2026-12-05

## Decision

A gate's timeout stays twice the median of the command's last 10 passing runs (floor 30 minutes, cap 120).
When a run of a command has timed out since its last pass, the timeout is at least 1.5 times the deadline of
the **first** such run, within the cap.

- Later timeouts do not raise it again.
- A run that fails some other way leaves it standing.
- A pass ends it, and its duration counts in the median as any pass does.
- The deadline is read when the run may start (after any hold, its gate slot and its base update), not when
  it was asked for: a run queued behind the one that timed out is the next run and gets the room.

Both writers of `gate.finished` (the lane's gate and the ship gate) record `timedOut` and `timeoutMs`, the
deadline that run had. An event without them says nothing of a timeout. No schema change.

## Why

Timeouts never fed the median, so a suite that grew past its deadline was killed every time and could never
pass to teach a longer one.

- **From the first timeout, not the latest.** From the latest, a command that hangs would climb 32, 48, 72
  minutes to the cap.
- **It stands past other failures.** A suite given 48 minutes that then fails a test has not shown it fits in
  32; dropping back would time it out again.
- **One raise has a limit.** A suite needing more than 1.5 times its old deadline still times out, until the
  command is split or made faster.
