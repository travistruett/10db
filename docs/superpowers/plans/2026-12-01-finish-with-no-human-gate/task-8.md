# Task 8: quiet watchpoints in the loop

Read the index's Brief and Global Constraints first. Size: Core (it removes a pull request hold for loop runs).
Depends on task 6.

**Files:**

- New `apps/daemon/src/watchpoints/loop.ts`: `quietForLoop` and `loopReviewReason`, exported from the module entry.
- `apps/daemon/src/watchpoints/brief.ts`: `watchpointReviewBrief` (BUILT signature) adds one line for each hit
  whose read `holdsMerge`: `10db's judge read this as <verdict>: check it before you approve.` It does so in every
  project, since outside the loop a read like that already holds the pull request.
- `apps/daemon/src/runner/runner.ts`:
  - the two places that compute `forced` from `watchpointReviewReason` (`finishWithoutGate`, around line 6187, and
    the gate-passed path, around line 6707);
  - `recordWatchpointReading`, where it calls `announceWatchpointReading`;
  - the `raiseWarnedLookCard` call (around line 2648).
- `apps/daemon/src/watchpoints/read.test.ts`: extend only.
- `apps/daemon/src/watchpoints/AGENTS.md`: one paragraph for the loop.

**Implements, exactly:**

```ts
export function quietForLoop(detail: WatchpointDetail): WatchpointDetail;
export function loopReviewReason(detail: WatchpointDetail | null): string | null;
```

**Calls, exactly:**

```ts
export function isLoopRun(db: DbReader, row: WorkstreamRow): boolean;
```

Also `watchpointReviewReason`, `holdingHits`, `holdsMerge` and `announceWatchpointReading`, all BUILT.

**In the runner, for a loop run (`isLoopRun(db, row)`).**

1. `forced` is `loopReviewReason(watchpoints)` where it is `watchpointReviewReason(watchpoints)` today. An Ask hit
   and a Hold hit both force a Review. The reason reads `a watchpoint needs checking: <labels>`.
2. The reading is recorded as `quietForLoop(watchpoints)`:
   - `announceWatchpointReading` then posts only the Show notice;
   - `raiseReadDisagreement` is never reached;
   - `delivery/watchpoint-hold.ts` `holdingHits` finds nothing (G1).

   The quieted copy keeps its `reads`, so the Review's brief still carries the judge's verdict.
3. `raiseWarnedLookCard` is skipped. The reviewer's ⚠ at the limit is already in the BUILT retry-limit follow-up
   (G2).

A Review or QA step on the same head reads again and quiets again. The guardrail hold reads the path list alone,
and nothing here touches it (G3).

**State-table rows:** G1, G2, G3 (unchanged, because nothing here touches it).

**Tests.** Extend `read.test.ts`, which already tests `holdingHits` and `readVerdict`. Use a detail with one Hold
hit and one Ask hit whose acted read is `finding`, and check:

- `holdingHits(quietForLoop(d))` is empty;
- `loopReviewReason(d)` names both hits;
- `watchpointReviewReason(quietForLoop(d))` is null.

Value card: `protects=a loop run never holds a pull request on a watchpoint, yet is still reviewed; fails_when=a
quieted hit still holds, or no review is forced; why_new=core: what may merge without the builder; no_claim=the
guardrail hold, which is separate`.

**Spec sections:** "3.2 The loop's cards", the Watchpoint and Guardrail hold rows; the brief's call 1, "Watchpoints
are quieted".
