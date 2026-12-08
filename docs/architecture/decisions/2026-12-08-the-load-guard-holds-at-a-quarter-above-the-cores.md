# The load guard holds new work at a quarter above the cores for 90 seconds

- **Date:** 2026-12-08
- **Supersedes:** the overload and clear levels of
  `decisions/2026-11-14-one-admission-gate-holds-lanes-on-load-disk-and-a-machine-cap.md` (its disk floor, lane
  cap, holds and card stand)

## Decision

Overloaded means the one-minute load stays above **1.25×** the cores for **90 seconds**, sampled every **15
seconds**, and the overload ends when the load is at or below the core count (`DEFAULT_OVERLOAD_FACTOR`,
`DEFAULT_SUSTAINED_MS`, `DEFAULT_SAMPLE_MS`, `DEFAULT_CLEAR_FACTOR` in `apps/daemon/src/load/guard.ts`). What an
overload holds is unchanged: new lanes, a lane's next session, a task's gate and a ship's gate. Running lanes and
gates are never stopped.

## Why

On 2026-12-08 the builder's 10-core Mac sat at a one-minute load of 15 to 21, with peaks past 40, while three
hand-run sessions ran their pre-push checks, vitest and dev servers. The Mac was sluggish throughout, and the
guard never held anything: 2× the cores for 5 minutes is 20 sustained, a level the Mac stayed just under. A
quarter above the cores is the point where runnable work already waits for a core; 90 seconds is long enough
that one check's burst (a type check, a lint) does not trip it, and short enough that lanes stop piling on while
the builder works. Clearing at the core count rather than above it keeps a load hovering near 1.25× from
flapping the hold at every sample.

The guard reads the load average only; what is busy is read (`ps`, `lsof`) only while an overload is on, so
sampling twice as often costs nothing measurable.

10db's own lanes count toward the load, so a burst of lane tests can trip the guard itself. That holds only new
admissions until the load falls, which is the intent: a saturated Mac admits nothing more, whoever saturated it.
Turned down: sizing each lane's core share by the load 10db does not own. Nothing samples owned CPU below the trip
point,
a Codex lane's shells and a lane's own containers would read as foreign load, and a lane's budget is fixed when
its session starts.
