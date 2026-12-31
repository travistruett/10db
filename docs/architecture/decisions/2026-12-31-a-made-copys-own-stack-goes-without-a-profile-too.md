# A made copy's own Docker stack goes with it, copy profile or not

- **Date:** 2026-12-31
- **Amends:** `decisions/2026-12-08-10db-names-starts-and-removes-a-copys-compose-stack.md`

## Decision

**Built.** `retireCut` removes the compose stack of every copy the app runtime made, containers, networks and
volumes, when the copy is retired:

- **With a copy profile**, as before: the stack goes first, then the project's teardown runs.
- **Without one, in a project with Docker on:** the project's teardown runs first, since it may run inside the
  stack, and 10db removes what is left. With no teardown command that is the whole stack.
- **Only the copy's own:** the stack must carry the copy's own name and run from the copy's folder. A stack that
  stood before the copy and was taken over by it is left alone, as is any stack under another name.
- **A proof still fails its clean-up** when 10db had to remove the stack: `RetiredCopy.leftStack` names it.
- **Docker not running** leaves a note for the later sweep, and an Inbox line only for a project with a profile.
  A Docker that hangs or errors is treated the same without a profile, since there may be nothing to remove.

This holds for every account kind: no session takes part.

## Why

A project that is still being set up has no teardown command, and setting it up takes several tries. Each try
left its stack behind with its folder already deleted: three tries of an eight-service project left 16 containers
running, about 0.2 GB of Docker's memory (the services that read the folder had stopped) and 5.2 GB of volumes.
A stack that does not need its folder would keep all of its memory, which the next start waits for.

Passing the proof once 10db has cleaned up was turned down: a lane's own copy is removed only by the project's
teardown, so the proof would call a setup clean that leaves a stack behind on every task.
