# Task 7: quiet watchpoints in the loop

Read the index's Brief and Global Constraints first. Size: Core (it removes a pull request hold for loop tasks).
Depends on task 6.

**Files:**

- New `apps/daemon/src/watchpoints/loop.ts`: `quietForLoop` and `loopReviewReason`, exported from the module entry.
- `apps/daemon/src/watchpoints/brief.ts`: `watchpointReviewBrief` adds one line per hit whose read `holdsMerge`:
  `10db's judge read this as <verdict>: check it before you approve.` The signature is BUILT. The line shows in
  every project, since a non-loop read like that already holds the pull request, and the reviewer should know why.
- `apps/daemon/src/runner/runner.ts`: the two places that compute `forced` from `watchpointReviewReason`
  (`finishWithoutGate`, around line 6187, and the gate-passed path, around line 6707), `recordWatchpointReading`'s
  call to `announceWatchpointReading`, and the `raiseWarnedLookCard` call (around line 2648).
- `apps/daemon/src/watchpoints/read.test.ts`, which already tests `holdingHits` and `readVerdict`: extend only.
- `apps/daemon/src/watchpoints/AGENTS.md`: one paragraph for the loop.

**Implements**, exactly (index, Interfaces): `quietForLoop`, `loopReviewReason`. **Calls:** `isLoopTask`,
`watchpointReviewReason`, `holdingHits`, `holdsMerge`, `announceWatchpointReading`.

**In the runner, for a loop task (`isLoopTask(row.taskId)`):**

1. `forced` is `loopReviewReason(watchpoints)` where today it is `watchpointReviewReason(watchpoints)`. An Ask or a
   Hold hit both force a Review. The reason reads `a watchpoint needs checking: <labels>`, and the builder is not
   named.
2. The reading is recorded as `quietForLoop(watchpoints)`. So `announceWatchpointReading` posts only the Show
   notice. `raiseReadDisagreement` is never reached, since no hit is Ask. `delivery/watchpoint-hold.ts`
   `holdingHits` finds nothing, since no hit is Hold and no read is acted (G1). The quieted copy keeps `reads`, so
   the Review's brief, which `watchpointReviewBrief` builds from the newest row, still carries the judge's verdict.
3. `raiseWarnedLookCard` is skipped. The reviewer's ⚠ at the limit is already in the BUILT retry-limit follow-up
   (G2).

A Review or QA step on the same head reads again and quiets again, so a later step never restores the hold. The
guardrail hold (`delivery/guardrail-hold.ts`) reads the path list alone, and nothing here touches it (G3).

**State-table rows:** G1, G2, G3 (unchanged, by not touching it).

**Tests.** Extend `apps/daemon/src/watchpoints/read.test.ts`, with no new file. Given a detail with one Hold hit and one Ask hit whose acted read is `finding`: `holdingHits(quietForLoop(d))`
is empty, `loopReviewReason(d)` names both, and `watchpointReviewReason(quietForLoop(d))` is null. Commit value
card: `protects=a loop run never holds a pull request on a watchpoint, yet is still reviewed; fails_when=a quieted
hit still holds, or no review is forced; why_new=core: what may merge without the builder; no_claim=the guardrail
hold, which is separate`.

**Spec sections:** "3.2 The loop's cards", the Watchpoint and Guardrail hold rows; the brief's call 1, "Watchpoints
are quieted".
