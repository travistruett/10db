# A worktree lane's design check runs the project's preview command on a port of its own

- **Date:** 2026-11-30

## Decision

When a lane in a worktree calls `check_design`, 10db runs the project's preview command in that worktree for the
length of the one check and shoots the page there (`apps/daemon/src/preview/worktree-preview.ts`):

- It runs through the unslotted gate runner, under the gate's sandbox, in the worktree, with no project id (so
  Docker is never turned on for it), and its process tree goes in a preview ledger as the shared preview's does.
- It takes a free loopback port that is not the app address's, the daemon's or another running worktree
  preview's. The command is given `export PORT=<port>` ahead of it, every whole-number occurrence of the app
  address's port on its command line is moved to the new port (`vite --port 5173`, `next -p 3000`), and
  `TENDB_APP_URL` names the new address. A separate copy's id is passed as for any gate command, so a command
  that picks its databases by `TENDB_COPY_ID` keeps using the copy's.
- It waits up to 120 seconds for the new address to answer. A nonzero exit, or nothing answering by then, ends it
  and the check answers why, in words that say how to make the command take its port; when the shared address
  started answering instead, the answer says the command can't take another port.
- It stops when the check is done, when the lane's session ends, or when the daemon stops. It needs Allow
  localhost in the project's sandbox settings, and says so without it.
- The shot reuses the project's shared sign-in: a localhost cookie is shared by every port.

Databases and caches are whatever the project's own configuration names; 10db does not isolate them beyond the
copy id it already passes.

## Why

The shared preview serves the shared checkout only, so a worktree lane had nothing to shoot and compared by
reading HTML. Running the same command the builder already set up, in the worktree, gives the lane its own app
without a new setting.

`PORT` is exported on the command line rather than added to the sandbox's inherited environment, which would
widen what every sandboxed command inherits. Moving the port on the command line covers dev servers that take it
as a flag; an unrelated equal number on the same line moving too is accepted as rare. Keeping a worktree preview
up between checks was turned down: it adds a lifecycle to own, and one check's length is enough.
