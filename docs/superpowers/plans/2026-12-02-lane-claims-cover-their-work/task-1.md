# Task 1: the partition, and one owner function

Read the plan index's Brief and Global Constraints first. Decision: "Partition" and "One owner".

## Files

- New `apps/daemon/src/guard/owning-claim.ts` (+ export from `guard/index.ts`); `guard/judge.ts` (`judgeRelative`).
- `apps/daemon/src/watcher/strays.ts` (`isClaimed`, so `findClaimed`/`findStrays` follow the partition).
- New `apps/daemon/src/delivery/folder-owners.ts` (+ export from `delivery/index.ts`).
- `apps/daemon/src/runner/claim-yield.ts` (`claimedChanges`), `apps/daemon/src/runner/gate-foreign-owner.ts`
  (`foreignOwner`).

## Interfaces (quoted from the index)

```ts
export type OwningClaim =
  | { readonly kind: 'hazards'; readonly names: readonly string[] }
  | { readonly kind: 'area'; readonly name: string }
  | { readonly kind: 'none' };
export function owningClaim(rel: string, project: Pick<ProjectDto, 'areas' | 'hazards'>): OwningClaim;
export function holdsOwner(
  rel: string,
  project: Pick<ProjectDto, 'areas' | 'hazards'>,
  claims: readonly { readonly kind: ClaimKind; readonly name: string }[],
): boolean;
export function folderOwners(
  db: DbReader,
  projectId: ProjectId,
  paths: readonly string[],
): ReadonlyMap<string, WorkstreamId | null>;
```

## Behaviour

- `owningClaim` reads `classifyPath`: hazards non-empty → `hazards` (all of them); else `areas[0]` (classifyPath keeps
  the project's order and puts the catch-all in only when nothing else matched) → `area`; else `none`.
- Judge: outside a pass, an area path is allowed only when the run holds its owning area. The deny names it:
  "`<rel>` belongs to area "`src`" (it also matches "`home`"; the first area in the project's list owns a shared
  file). Call the request_claim tool for area "`src`"." Hazard handling and the pass-page check (`unheldPage`) are
  unchanged.
- `isClaimed` (strays): `holdsOwner`, except the whole-project page branch, which stays as it is (passes).
- `folderOwners`: one `activeClaimLookup`-style read for the project; candidates are runs not DONE or CANCELLED with
  `worktreePath === null`; a path's owner is the candidate holding its owning claim (every hazard of a `hazards`
  owner). Hazards split across runs, or `none` → null. No git.
- `claimedChanges(db, git, row)`: changed paths `folderOwners` gives to `row`, less start dirt, less secrets, less paths
  equal to its own lane tip (unchanged), less `pathsLanesCommitted` (backstop, unchanged; log once when it removes a
  path the partition gave to `row`). Its signature is unchanged.
- `foreignOwner(db, row, foreign)`: the owner is `folderOwners`' answer for the foreign paths; it counts only when its
  state is in `CAN_SETTLE` (unchanged), so no queued owner can deadlock a gate.

## Tests

- New pure rule-table test of `owningClaim`: a hazard path, an area path matched by two areas (first wins), the
  catch-all, a `.git` path (none). Value card: protects=one owning claim per path; fails_when=two areas both own a
  shared file; why_new=claims (core); no_claim=folder ownership through the database.
- One wiring test of `folderOwners` on a real SQLite file: two runs holding `src` and `home`, a path both match (owned
  by the `src` holder), a hazard path whose hazards are split (null). Value card: protects=one owner per changed path;
  fails_when=the owner ignores area order or a split hazard; why_new=claims (core); no_claim=git's view of changes.
- Extend an existing case in `guard/judge.test.ts`: a run holding `home` is denied a file `src` owns, with the message.
