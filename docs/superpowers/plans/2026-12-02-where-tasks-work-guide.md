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

| | Your Folder | Separate Copies |
| --- | --- | --- |
| Where commits go | your checkout, on the branch you have out | a copy's own branch; Commit Directly moves your branch to it after review and the gate pass; Pull Requests opens a pull request |
| What you see, and when | each change as it is made, in your editor | nothing in your folder until it lands |
| What runs at once | one task; others wait for the folder | up to Most Tasks at Once, held back when memory is short; landings go one at a time |
| What it needs | nothing | Commit Directly: a gate command. A database per copy if tasks need one (the copy set-up command) |
| What it can't do | run two tasks together; a waiting task is moved aside when another needs the folder and comes back at its next start | take a task with no review step or one that changes dependencies (those run in Your Folder and say why); show before-landing pictures unless the project has a copy app command |
| Disk and memory | none extra | about 1 GB a copy, plus its containers' memory |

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
