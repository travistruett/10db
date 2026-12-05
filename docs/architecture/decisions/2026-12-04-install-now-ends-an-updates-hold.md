# Install Now ends an update's hold, and every place that shows the hold says so

- **Date:** 2026-12-04
- **Amends:** `decisions/2026-12-03-a-held-lane-says-which-hold-and-an-update-never-waits-on-a-held-lane.md`, `decisions/2026-11-25-self-updates-install-in-windows.md`

## Decision

**Install Now during a drain installs over the steps still running at once.** It no longer waits for
`DRAIN_LIMIT_MS`. Startup recovery puts each cut-off lane back first in line after the restart. A running gate
still holds the install, timed from when the drain began, as before: it can keep the install waiting until the
gate ends, and `DRAIN_HOLD_CAP_MS` still lets the drain go. Install Now before a drain only starts the drain, and
running steps get the limit. Settings and the Factory pill offer the button during a drain and say beside it that
it cuts off running steps.

**Work held by the drain says the update holds it.** A queued run's wait is `QueueWaitKind.Update`, not
`Machine`, while the drain holds new work. It, the wait of a run held at its next session or gate, and a status
line (`update-drain`) say that Install Now ends the wait once any running check finishes
(`INSTALL_NOW_ENDS_WAIT`). The queued wait and the status line name what the update waits on: the running steps by
task title, then batches, delivery jobs and shaping conversations.

**That status line skips the hysteresis.** It is shown the moment the drain begins and removed the moment it ends
(`atOnce`), and the line that said until when the update waits for a quiet moment goes at the same moment.

## Why

A queued run's wait said "for the Mac to be less busy" while an update held it, and `status` said nothing was
holding new work: the quiet-moment line was released when the drain began and nothing took its place. The builder
could not tell why nothing started, or what would end it.

Saying "Install Now ends the wait" needed it to be true. It did nothing during a drain, and the button was hidden,
so the only ways out of a long step were to wait for the limit or turn the self-update off. The alternative, to
word the hold without it, would leave the builder with no way to take the update now. A press cuts off sessions in
flight, which the text beside the button says. A gate is not cut off, since a restart would start its suite over.

## Provider parity

The drain, the waits and the status line are the daemon's state, the same for a Claude plan, Bedrock, an API key
and a ChatGPT/Codex plan.
