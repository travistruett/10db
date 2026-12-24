# A detached server is ended only when it is proved the copy's

- **Date:** 2026-12-24

## Decision

An App Start Command can leave its server in a session of its own (Node's `detached`, `setsid`, a process manager).
The ledger never sees whose it is: the command's part in it is over before a sample. A stop ends such a server only
when all of this holds, read from the process table and `lsof` at that moment (`app-runtime/left-server.ts`):

- the runtime cut the copy itself;
- the server listens on the app's port, and its working directory is in the copy's folder;
- it, every process above it up to launchd, and everything in its process group started no earlier than the command.

In a task's standing copy nothing is asked and nothing more is signalled. When something still answers at the address
after a stop, the Try It panel says so and names the process, instead of going back to rest as if the app had gone.
It is asked afresh at each read, so a server that comes up late or restarts itself is named at the next one, within a
minute. A container's app is left out: a standing copy's containers are its batch's and keep running.

Only the server, what it started and its process group are ended. A process manager above it, in a group of its own, is
not: it may run the builder's other programs by then. One that starts the server again is named as above. 10db holds
the address in memory, so a restart forgets it.

## Why

Stop said the app was gone while its server kept its port and memory, and the next start could be answered by it.

A standing copy is shared: lanes and the builder run servers there, on the same port by the same env, so no reading
tells one from another. Being honest costs the builder one `kill`; a wrong guess would end their work.

Turned down: any path a process has open in the copy's folder as proof (Spotlight and an editor open files there and
are launchd's children too); reading a mark from the environment, which 10db never reads; and refusing a start while
something answers, since a command that finds its app already running and prints its address works today.
