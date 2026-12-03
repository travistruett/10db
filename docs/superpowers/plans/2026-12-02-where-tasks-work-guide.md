# Plan: Where Tasks Work, explained in Settings and asked in project setup

Size: **Feature** (desktop only: help text, one guide, one setup field). Milestone 5 of
`docs/superpowers/specs/2026-12-02-10db-workspace-modes-design.md` (§3, bullets two, three, five and six). One
implementer end to end, one pull request. No daemon change, no migration, no unit test.

## Brief

- **What changes for you:** the Where Tasks Work row's help is true for each delivery; Settings › General gains a
  guide, "How Your Folder and Separate Copies Work"; adding a project asks Where Tasks Work after When Work Is
  Finished, as two cards with the trade-offs, the recommended one marked.
- **What it buys:** a new user picks a mode knowing what it costs, from Settings and setup alone.
- **What could go wrong, and how we'd know:** the texts claim something the app does not do; each claim below is
  tied to built behaviour, and the reviewer checks them against it.
- **Calls you might disagree with:** setup preselects Separate Copies for a pull-request project and Your Folder for
  Commit Directly (copies are offered there once a gate command is set, not preselected). The stored default for a
  project made any other way stays Your Folder. Changing either is one line.
- **Needed from you:** nothing.

## Global constraints

- Root `AGENTS.md`, `DESIGN.md`, `apps/desktop/AGENTS.md`, `apps/desktop/src/views/settings/AGENTS.md`,
  `apps/desktop/src/views/project-setup/AGENTS.md`, `apps/desktop/e2e/AGENTS.md`. Mantine components and the
  existing patterns (`PageGuide`/`usePageGuide` in `apps/desktop/src/shell/page-guide.tsx`; a `<page>-guide.tsx`
  beside the page, as `areas-guide.tsx`; setup fields as `delivery-field.tsx`). No new look.
- Words: Your Folder, Separate Copies, Commit Directly, Pull Requests, Most Tasks at Once, exactly. Short sentences,
  no em dashes, no jargon (no "worktree", "lane", "claim" in builder-facing text).
- Every sentence shown to the builder must be true of what is built. The facts:

Facts, per delivery (checked against the daemon):

| | Your Folder | Separate Copies |
| --- | --- | --- |
| Where commits go | Pull Requests: a new branch cut from the base branch, in your checkout; 10db switches to it and back when the work ships, closes or is abandoned, unless you moved it or left changes. Commit Directly: your checkout, on the branch you have out | A copy's own git worktree and branch. Pull Requests: a pull request, opened one at a time. Commit Directly: after review and the gate pass, the base branch moves to it |
| What you see, and when | each change as it is made, in your editor | Pull Requests: nothing in your folder, the work is in its pull request. Commit Directly: nothing until it lands |
| What runs at once | one task; others wait for the folder | as many as Most Tasks at Once allows, held back when memory is short; Commit Directly landings go one at a time |
| What it needs | Pull Requests: a clean checkout to start. Commit Directly: nothing | Commit Directly: a gate command. Pull Requests: nothing extra |
| What it can't do | run two tasks together. A waiting task is moved aside when another needs the folder and comes back at its next start only under Commit Directly with a gate command; otherwise a waiting task with uncommitted changes keeps the folder until it finishes | Commit Directly only: take a task with no review step or one that changes dependencies (those run in Your Folder and say why); show before-landing pictures unless the project has a Copy App Command |
| Disk and memory | none extra | each copy is a full checkout, plus its containers' memory |

Under Commit Directly, copies are cut from and land on the base branch, so setup sends the folder's default
branch as `baseBranch` and Settings shows Base Branch there while copies are on.

## Parts

1. **Help text** (`project-general-form.tsx`): the Where Tasks Work row's description and help come from one pure
   function of (delivery, mode) returning the four short texts built from the table. Remove any sentence that says
   one copy runs at a time or that teardown is required.
2. **Guide** (`general-guide.tsx`, opened from the row's hover card and the page header as the other guides are):
   three steps (one task in your folder; several copies on one stack; a copy landing) and the table above as its
   example. Stills only if the other guides have them and they are cheap; otherwise the steps are text with the
   existing step layout.
3. **Project setup** (`views/project-setup/where-tasks-work-field.tsx`, used by `project-setup.tsx` after the
   delivery field; `project-input.ts` sends `workspaceMode`, and `localCopies: true` with it under Commit Directly):
   two cards, two lines each from the table, the recommended one marked "Recommended". Pull Requests: Separate
   Copies preselected. Commit Directly: Your Folder preselected; Separate Copies is offered only when the gate field
   has a command, else disabled with "Needs a gate command".
4. **e2e**: `first-run.spec.ts` picks a mode in setup and sees the project's Settings row agree. The existing
   `project-setup.test.tsx` is updated only where its expectations break.

## Run before review

The dev UI against a throwaway daemon: screenshots of the row's help per delivery (four), the guide, and the setup
field in its three states. The builder sees these before the pull request is marked ready.
