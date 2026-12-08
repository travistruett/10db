# app-runtime

One daemon service runs the app of every copy that is not a pass's: a task's (Open Preview, a lane's pictures), a
scratch copy's, an onboarding proof's (Test in a Copy). A pass's own app is Task 3's.

- `app-runtime.ts` holds the registry (one entry per copy), the leases and the times, all in memory. Its only
  records are the journals (`delivery/copy-journal.ts`) and the park records.
  - `hold` places the target, shares one start between holders of a copy (it aborts only when every holder has
    gone), then verifies the app through `app-verify/` and answers a lease. The check is reused while the app
    still answers and the last one reached as far; a failed one is run again.
  - Only an app that did not come up fails a hold (`blocksStart`). A sign-in or page that fails leaves a lease
    with a verdict, and `signedIn` false: a dev login that could not run (`SignInStep.Setup`) is no sign-in, so a
    caller that needs one checks `signedIn`, never only the verdict.
  - A standing lane copy is run in, never cut or removed here, and is parked and woken under its batch. A copy the
    runtime made (`copy-cut.ts`) is cut at a commit, journalled first, and parked under its own copy id.
  - A task with no standing copy is cut at its branch's tip. A made copy whose ref has moved, or that a standing
    copy now replaces, is retired and cut again only when no other lease holds it; a held one is served as it is.
  - `quiesce` ends a start under way, waits out every lease, stops the app and its containers, and refuses
    holds until `resume`; delivery calls it around a copy's retirement. `retire` tears a made copy down and
    removes it.
  - `sweep` retires every journal a dead daemon left (`app-copy:` and the older `try-copy:<projectId>`).
- `copy-cut.ts` makes and removes a made copy; `batch-busy.ts` says whether a lane, gate or ship check of a batch
  runs, which keeps its app from being stopped.
- No budget, measurement or idle stop yet: every start is admitted. The shapes for them are in
  `packages/contracts/src/app-resources.ts`.
