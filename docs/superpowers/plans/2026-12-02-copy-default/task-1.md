# Task 1: a local project may default to copies; teardown is optional

Spec: "1.2 Copy as the default, and moving tasks" (first, third and sixth bullets).

## Files

- `packages/contracts/src/entities.ts`: `ProjectInput`'s refine (the default near line 668 stays `shared`).
- `packages/db/src/store/projects.ts`: `updateProject` (the refusal near lines 411-414; the teardown check).
- `packages/db/src/store/tasks.ts`: `placementFor` (near line 445).
- `apps/daemon/src/placement/propose.ts` `proposePlacement`, and Shape's `draftPlace`.
- `apps/daemon/src/delivery/start.ts`: the three checks that require a teardown command.
- `apps/desktop/src/views/settings/project-general-form.tsx` and its values/state files: only the validation that
  requires the teardown command (task 4 owns the rest of the form).

## What it must do

- `workspaceMode: worktree` is accepted for a local project when `localCopies` is on and it has a gate command;
  refused otherwise with a sentence naming what is missing.
- `placementFor`, `proposePlacement` and `draftPlace` treat such a project as they treat a pull-request one (the
  default, the isolate list, the `ownCopy` kinds).
- A write whose result would be a local project defaulting to copies without a gate command or with `localCopies`
  off returns the default to `shared` in that write. It resets only when the result is invalid: a change to pull
  requests keeps a copies default, and a default the patch names explicitly wins when it is valid.
- `ProjectPlacement` (`apps/daemon/src/placement/propose.ts`, about line 19) gains `localCopies` and `gateCommand`.
- `start.ts` about line 288 joins `localCopies` and the teardown command in one condition: split it. Three doc
  comments in `entities.ts` (about 675, 873, 992) still say teardown is required. The form's `showCopyFields` keys
  on `errors.copyTeardownCommand` (`project-general-form.tsx`, about 65 and 211). `pass-open.ts` and `copy-setup/`
  already handle a null command.
- `copyTeardownCommand` is optional everywhere it was required; a copy with none pins `''`.
- Turning the default back to Your Folder moves no existing task.

## Tests (only these)

- Extend the existing project-store test that covers the worktree refusal with: accepted with copies and a gate;
  the default returns when the gate goes. Red first.
  `Value: protects=a local project's copy default is held only while it can make copies; fails_when=a default of copies survives losing the gate; why_new=core (project settings that decide where work is written); no_claim=placement of any one task`.

## Notes

`packages/db/AGENTS.md` and `apps/daemon/src/delivery/AGENTS.md`, within budget. A decision file in the decisions
folder, named `2026-12-02-a-commit-directly-project-may-default-to-separate-copies`.
