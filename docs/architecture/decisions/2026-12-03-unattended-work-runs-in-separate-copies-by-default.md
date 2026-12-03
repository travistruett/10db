# Unattended work runs in separate copies by default, and Your Folder is an advanced option

- **Date:** 2026-12-03
- **Amends:** `decisions/2026-12-02-a-commit-directly-project-may-default-to-separate-copies.md` (it let a
  Commit Directly project default to copies; setup still recommended Your Folder there), and
  `decisions/2026-10-27-worktree-mode-per-project.md` (it made `shared` the default)

## Decision

- A new project's tasks work in separate copies (`workspaceMode: worktree`) unless the builder picks
  otherwise, whether the project is made through the API, the agent skill or the app. `ProjectInput` leaves
  `workspaceMode` and `localCopies` optional and fills in what is left out: copies wherever the project can run
  them (pull request delivery, or local delivery with a gate command, which turns `localCopies` on), and the
  folder otherwise. `projects.workspace_mode` defaults to `worktree`.
- A Commit Directly project with no gate command still starts in Your Folder: a local copy lands only after
  the gate runs. New Project says "Needs a gate command" on Separate Copies, and once a gate is typed the form
  goes back to copies on its own.
- Your Folder stays, as an advanced and experimental option. New Project and Settings list Separate Copies
  first, recommended, and Your Folder under an "Advanced" caption with an Experimental badge and one line:
  "Runs one task at a time in your own checkout, for a project that can't run in copies yet." The Board's
  per-task placement control puts Separate copy first and marks Your folder Experimental, with the line as a
  tooltip.
- The shared-folder parallel router, which would have run several tasks at once in the builder's own folder,
  is dropped. The folder keeps running one task at a time
  (`decisions/2026-12-02-one-task-at-a-time-works-in-the-shared-folder.md`).
- Existing projects keep the mode they have. The migration that changes the column's default copies every row
  as it is, and `patchProject` sets no mode a patch does not name.

## Why

Tasks that run together in one folder break each other in ways no claim or gate wait fixes:

- A Django project loads every app at setup, so one lane's syntax error, mid-edit, breaks every other lane's
  tests.
- A migration a cancelled lane applied stays in the shared database, and the next lane's tests run against it.
- Generated clients (an OpenAPI client, an ORM's types) must be regenerated mid-task, and one lane's
  regeneration rewrites the files another lane is reading.
- Containers the project runs write through the bind mount into the folder, so one lane's container changes
  files under another.

A copy is a git worktree with its own files, its own seeded dependencies and its own teardown, so none of those
reach a sibling. Making copies the default puts every new project on the placement that works unattended, and
the folder stays for a project that can't run in copies yet.

Rejected: refusing a bare API body that names no mode on a gateless Commit Directly project (it would break
every caller that relies on the defaults), and landing a local copy without a gate (a copy's work would reach
the base branch unchecked).

## Provider parity

Copies are git worktrees made by the daemon, the same for a Claude plan, Claude through Bedrock or an API key,
and a ChatGPT/Codex plan. No provider path is involved.
