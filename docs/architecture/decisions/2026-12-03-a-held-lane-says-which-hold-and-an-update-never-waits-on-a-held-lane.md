# A held lane says which hold, and an update never waits on a held lane

- **Date:** 2026-12-03
- **Amends:** `decisions/2026-10-30-hold-work-while-the-mac-is-overloaded.md`, `decisions/2026-11-25-self-updates-install-in-windows.md`

## Decision

**A lane held at its next session or its gate says so.** A `Hold` (`verify/gate-slots.ts`) names itself:
`reason()` is `{ kind, since }` with `HoldKind.Overload` (the load guard, since its episode began) or
`HoldKind.Update` (the drain, since it began), and `holdBoth` answers the first of its holds that holds and tells
`untilClear`'s `onHeld` each hold the caller waits at in turn. The runner waits through `runner/hold-wait.ts`,
which records the hold on the run's wait (`QueueWaits.held` / `endHeld`: `QueueWaitKind.Machine` for the
overload, the new `QueueWaitKind.Update` for the update; `since` is when the lane first waited and stays across
one hold turning into the other). The Board card and Factory's row read it: "Held: the Mac is overloaded · 12m"
or "Held: an update is waiting to install · 12m", in orange, in place of "Building" or "Checking". The stall sweep
does not count such a wait as idle time.

**The log says what happened.** A held gate logs `gate held, not started: <why>` and, once the hold lets go,
`gate no longer held`; `gate started` is logged only when its process begins (`onStarted`), for a lane's gate and
a ship gate alike. A held session logs `session held, not started: <why>`.

**Each gate run keeps its own log.** A held run writes its note to `<run>-<n>-held.log` beside the gate's own
`<run>-<n>.log` (which a started gate truncates, and whose creation time the stall sweep reads as the gate's
age). `nextGateRun` counts `-held` files, so a run that was held until a restart keeps its number and its note,
and the run after it takes the next one.

**An update never waits on a held lane.** The drain waited for lanes counted by `midSessionWaits`, and took off
only the lanes parked at the drain itself. A lane held for load waits at the load guard first (`holdBoth` waits
for the guard, then the drain), so it counted as mid-session: the update waited for a lane that waited for the
Mac, and the drain held every other lane meanwhile. `holdBoth` now counts its waiters (`parked`, `parkedAt`) and
the count takes off every lane held at either hold. The limits stand as they were, now stated here: running work
holds a drain for at most `DRAIN_LIMIT_MS` (10 minutes) before the install goes over it, a running gate for at
most `DRAIN_HOLD_CAP_MS` (30 minutes) before the drain is let go, and a held lane or gate not at all.

## Why

On 2026-11-14 the load guard and a waiting update held two lanes for about 100 minutes. One lane showed
VERIFYING and the log said `gate started` for a gate that had no process; the other showed RUNNING with no
session after a handoff. Nothing said either was held, and the held gate's log was overwritten by the next run,
so the only trace was the daemon log. The update waited for the Mac to calm down because the drain counted the
load-held lane as mid-session, and while it waited it held every other lane too: sustained load elsewhere froze
the factory with no limit. Counting held lanes as parked breaks that loop without changing the limits on work
that really runs. Showing the hold where the lane is shown, and logging what happened rather than what was
asked for, lets the builder tell a held lane from a stuck one.

## Provider parity

Nothing here reads a provider: holds, waits and logs are the daemon's, the same for a Claude, Bedrock, API key or
ChatGPT/Codex lane.

## Not done

A held lane that is waiting on the overload still shows no figure for the load on its card; the Factory pill and
`GET /admission` say it for the whole Mac.
