# Task 4: the Where Tasks Work row and Move Open Tasks

Spec: "3. Settings and onboarding" (first and fourth bullets only; help texts, the guide and project setup are a
later milestone). Size: Feature.

## Files

- `apps/desktop/src/views/settings/project-general-form.tsx`, `general-values.ts`, `project-fields-state.ts`,
  `general-field-homes.ts`; regenerate the settings index (`pnpm --filter @10db/desktop generate:settings-index`).
- `apps/desktop/e2e/loop.spec.ts`: the copy section.

## What it must do

- One row, **Where Tasks Work**, in Running Tasks, for both deliveries: Your Folder or Separate Copies. It replaces
  Default for New Tasks (pull requests) and the Separate Copies switch (Commit Directly).
- Under Commit Directly, choosing Separate Copies saves `localCopies: true` and `workspaceMode: worktree` together;
  with no gate command the option is disabled and the row says "Needs a gate command" with a link to that field.
  Choosing Your Folder saves `workspaceMode: shared` and leaves `localCopies` as it is.
- The copy set-up fields (set-up command, teardown command) show whenever copies are on; teardown is not required.
- **Move Open Tasks**, beside the row: asks the route with `dryRun`, shows "Move 7 tasks to Separate Copies; 2
  stay" with the stayed reasons on hover, then moves on confirm. Hidden when nothing would move, and disabled with "Save first" while the form has unsaved
  changes (the form is buffered: `dirty` in `project-fields-state.ts`).
- With the switch gone the page no longer turns `localCopies` off; a project on Your Folder with copies on can still
  place one task in a copy by hand. Say so in the page's `AGENTS.md` note.
- Mantine components and the page's existing row pattern; no new look. Title Case labels as the page uses.

## Tests

No unit test. The loop e2e's copy section sets the row to Separate Copies, uses Move Open Tasks, and starts the
moved task as a copy (in place of the switch and the drawer placement it uses today, about lines 738-752). It also
  starts one task that cannot be a copy and sees it run in Your Folder with its reason (task 2's hand-off in
  `services.startTask`). Run it locally once.
