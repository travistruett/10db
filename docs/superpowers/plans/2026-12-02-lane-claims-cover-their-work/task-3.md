# Task 3: overlapping areas conflict

Read the plan index's Brief and Global Constraints first. Decision: "Exclusive coverage" and the Why paragraph on
Ampsio's 7 overlapping pairs.

## Files

- `packages/db/src/store/claims.ts` (`claimConflictIn`, `acquireClaims`), a new `area_overlaps` source: an
  `app_settings` key per project (`claims.area_overlaps.<projectId>`, JSON pairs) so no migration is needed.
- `apps/daemon/src/` wherever areas are saved (Settings' areas route) and daemon start: compute pairs from
  `git ls-files` of the project's checkout with the same glob matcher `classifyPath` uses.

## Interfaces

Implements `setAreaOverlaps` as in the index. `claimConflictIn` treats a requested area as held when any area paired
with it is held in the same scope; the whole-project page already conflicts with every area (confirm and keep).

## Behaviour

- Recompute on area save, on daemon start, and when the base branch's tracked-file list changes by more than adding
  files under an existing glob (cheap rule: recompute at most once per landing, debounced).
- Factory's wait line names the overlapping holder ("waits for X, whose area src shares files with home").

## Tests

- Unit test on a real SQLite file: a pair recorded as overlapping blocks the second acquire; a non-overlapping pair
  does not. Value card: why_new=claims (core).
- Pure test of the pair computation over a fixed file list (rule table).
