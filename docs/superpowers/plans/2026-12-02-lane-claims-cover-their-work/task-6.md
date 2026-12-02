# Task 6: what the builder sees

Read the plan index's Brief and Global Constraints first. Size: Feature (no core logic).

## Files

- `apps/daemon/src/inbox/` cards; `apps/daemon/src/scheduler/queue-waits.ts` (wait lines).
- The Settings areas section (`apps/desktop/src/views/settings/areas-section.tsx`) and a daemon read of shared files.
- `apps/desktop/e2e/loop.spec.ts` (or the e2e flow that already shows a Factory wait line).

## Behaviour

- `held` park, cause `off_base`: one project card (key `lane-park-off-base:<projectId>`): "Your folder is on `<branch>`,
  not `<base>`: 10db can't put N runs' work aside until it is back", naming the runs. Cause `changed` or `git`: the
  run's failed card note, or a task notice, naming the cause. Cards close when the park settles.
- A queued run waiting on a holder whose park is held: its wait line says so ("waits for `<title>`, whose work can't
  leave Your folder: `<cause>`").
- Unowned changed paths (`folderOwners` null, not start dirt, not secret) after a park or at start: one info notice per
  project, "Files in Your folder no task holds", listing them. No answers: nothing is changed for them.
- Settings, per area: "N files it matches belong to `<earlier area>`, which comes first" from a daemon read of
  `git ls-files` run when the section opens (not stored).

## Tests

- Extend one e2e flow through the real daemon: a held park's card or wait line appears and clears. No component test.
