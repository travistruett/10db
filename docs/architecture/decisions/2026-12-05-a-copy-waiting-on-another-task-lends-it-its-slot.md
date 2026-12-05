# A copy waiting on another task lends that task its slot

- **Date:** 2026-12-05
- **Amends:** `decisions/2026-12-02-a-commit-directly-project-runs-copies-up-to-its-task-cap.md` (what its cap counts,
  and its wait line)

## Decision

A project's Most Tasks at Once is counted over `copySlots` (`apps/daemon/src/delivery/copy-slots.ts`), not
over every copy at work (`copiesAtWorkOf`).

A copy at work **lends its slot** when it has an unfinished run and every unfinished run in it is queued or
paused by a usage limit with a dependency that is not done. The tasks it waits on are those dependencies outside
the copy, followed on through any task that has no copy at work or in line.

- When one of those tasks is in a copy at work, the two copies count once. A chain of waits counts once. A copy
  takes at most one lender's slot, so copies at work never pass the limit plus the lenders.
- When none is, the lender still counts, and a waiting copy that holds one of those tasks is cut though the
  limit is filled, ahead of older waiting copies. An admission hold still stops every cut.

Every other copy counts, a copy waiting on the builder included. No waiting copy is retired to free a slot.

A waiting copy's wait line reads "for one of N copies to finish its work, then its turn as the next copy. Held
by: …". It names up to three of the tasks whose copies count, then how many more, with those the builder must
move first and marked "which waits for you". A queued run shows this line when the project's lanes are full too.

## Why

On 2026-12-05 a project with a limit of 2 stopped for good: one copy's run was paused on a prerequisite, another
waited on the builder's answer, and the prerequisite's own copy waited for one of those two to finish. A copy
that can't work until another task lands must not be what keeps that task from starting.

Turned down: retiring the waiting run's copy, which puts its unfinished work at risk to free a number; and
freeing the slot of a copy that waits on the builder, who may answer at any time and set it working past the
limit. Provider parity: nothing here reads the account.
