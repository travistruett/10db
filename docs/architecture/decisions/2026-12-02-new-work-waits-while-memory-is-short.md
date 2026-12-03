# New work waits while memory is short

- **Date:** 2026-12-02
- **Amends:** `decisions/2026-11-14-one-admission-gate-holds-lanes-on-load-disk-and-a-machine-cap.md`

## Decision

The admission gate gains a fourth hold, memory (`load/memory.ts`, `AdmissionHoldKind.Memory`, Factory's pill
"Memory Low"; the order of lines is load, disk, memory, lane cap). It holds **new lanes** and cuts only, never a
gate, a ship, a landing or a teardown: those free memory. It samples every 30 seconds on a timer of its own and
holds when any is true:

- macOS reports critical memory pressure (`kern.memorystatus_vm_pressure_level` is 4);
- macOS reports a warning (2) **and** a lane or gate of 10db's is running: with nothing of 10db's running a
  warning is the builder's own apps, and holding could never ease it;
- the container engine's free memory is under the floor: `MemTotal` from `/info`, less each running container's
  `memory_stats.usage` less its `inactive_file` (`total_inactive_file` on cgroup v1), read over the engine socket
  with no CLI. It is read only while some project has Docker on, and with several sockets the lowest counts. A
  floor of 0 turns this clause off. OrbStack reports its ceiling as `MemTotal`, so it reads high there.

It lets go when none holds and the engine's free memory is at least the floor plus 1 GB (no margin with a floor of
0). A reading that fails is null and never holds. The floor is `memoryFloorGb` in Capacity (default 2, 0 to
1000), kept in the stored setting with no migration; a save from an older app keeps the saved floor.

A hold of 10 minutes with nothing running raises one Inbox card (fold key `machine-memory-short`) that opens
Capacity, withdrawn when the hold clears. The hold stops the next step of a copy that is already open (it cuts
through `admission.held()`), so a hold can outlast all work, which is what the card is for.

Under a standing warning the hold lifts when the last lane ends, the next tick launches up to the cap, and it
holds again: a burst throttle, not a bound.

## Why

Parallel local copies put several dev stacks on one Mac. Free disk and load do not see a Mac swapping or a Docker
VM out of memory, and both make gates time out in ways that read as the work's failure. macOS pressure is the
signal the OS itself uses; the engine's limit is a fixed VM share that pressure never shows. A warning with
nothing of 10db's running is excluded because holding would add nothing and the hold would never end. Gates and
teardowns are left running, as for the disk, because finishing them is what gives memory back. Provider:
independent; it measures the Mac.
