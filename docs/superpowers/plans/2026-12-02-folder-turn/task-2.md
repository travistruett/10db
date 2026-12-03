# Task 2: a waiting occupant gives the folder up

Read the index's brief, Global constraints and Interfaces first. Spec section: "2.1 The rule", the bullet "An
occupant that is waiting gives the folder up" and the table rows that park A.

## Files

- `apps/daemon/src/scheduler/owed-park.ts` (`owedPark`).
- `apps/daemon/src/scheduler/scheduler.ts` (where a claim conflict records `needClaim`).
- `apps/daemon/src/runner/claim-yield.ts` (`yieldClaimsWhileWaiting`), read only unless a change is needed.
- `apps/desktop/e2e/loop.spec.ts` (extend; no new spec file).

## Signatures it calls

```ts
export function owedPark(
  db: DbReader,
  row: WorkstreamRow,
  isRunning: (id: WorkstreamId) => boolean,
  needed: ReadonlyMap<WorkstreamId, readonly NeededClaim[]>,
): OwedPark | null;
```

## What it must do

- Today `owedPark` answers `taken` only for a Queued or Paused-on-limit holder whose claims a waiter needs, and null
  for a run waiting on a person. Add: a lane run in `WAITING_HUMAN` with no live session
  (`currentSessionId === null`, no lease) whose **folder** claim a waiter needs owes a `taken` park. A waiter that
  needs only one of its areas changes nothing for it.
- Its answer card stays open. When answered, the run is queued as today and waits its turn for the folder; its
  start puts its work back (`putBackFirst`).
- A run with no lane branch is never parked. `yieldClaimsWhileWaiting` already releases every claim of a waiting run
  with nothing uncommitted, the folder claim among them; with uncommitted work it keeps them and the waiter's line
  names it.
- The waits that give the folder up, each decided from the row alone:
  - a person: `WAITING_HUMAN`, no session, no lease (added here);
  - a limit: `PAUSED_LIMIT` with a need (today's `taken`, unchanged);
  - a prerequisite: `dependencyWaits`, which parks with no need (unchanged).
- A **Queued** holder whose only needed claim is the folder claim owes nothing: it is between two of its own steps,
  or waiting for a lane or an account, and its steps run inside its turn. Today's last line of `owedPark` parks any
  Queued holder with a need; leave the folder claim out of that need.
- The daily ceiling is not on the row (`opts.ceiling.reached()` in the scheduler), so a run queued at the ceiling
  keeps the folder in this milestone.

## Tests (only these)

- One case added to the `owedPark` rule table test if one exists (pure), else to `runner/lane-park.test.ts`:
  waiting-on-a-person holder, folder claim needed, owes `taken`; area only needed, owes nothing; a Queued holder
  with only the folder claim needed owes nothing. Value card `why_new=recovery and claims (core)`.
- e2e, `apps/desktop/e2e/loop.spec.ts`: where it starts one of two tasks, start both in Your Folder and check the
  second's wait line names the first and Your Folder, then that it runs after. Check which delivery the flow's project uses and that it can start two folder tasks; say
  so in your report. Run that spec locally before review.
