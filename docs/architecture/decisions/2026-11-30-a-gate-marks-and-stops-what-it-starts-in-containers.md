# A gate marks and stops what it starts in the project's containers

- **Date:** 2026-11-30
- **Amends:** `decisions/2026-11-08-a-project-turns-docker-on-for-its-gate-and-lanes.md`

## Decision

- **The gate's `docker` marks each command it starts in a container.** With the project's Docker switch
  on, the gate's PATH leads with a `docker` and a `docker-compose` (`sandbox/gate-container-work.ts`) that
  find the real program on the project's PATH and run it with `-e TENDB_GATE_RUN=<run id>` added after the
  first `exec` or `run` in a subcommand's place (after `docker`, `compose`, `container`, global options and
  their values). Every other command passes through untouched. The run id is a fresh UUID per gate run. A
  marked command also creates a file in the run's temp dir, so a gate that started nothing in a container
  costs no engine call.
- **When the gate ends, the daemon stops what carries the mark.** After the gate's process group is gone,
  timed out, aborted or exited, and before the temp dir is removed, `GateRun.stopContainerWork` lists the
  running containers over each engine socket (`node:http`, never the docker CLI) and inspects each:
  - one whose own env holds the mark (the gate's `docker compose run`) is stopped with `t=5`, never removed;
  - in one with exec instances, an exec run as root signals every process whose `/proc/<pid>/environ` holds
    the mark, but pid 1, with TERM, and after 5 s, with KILL, in the containers where TERM found any.
    The container keeps running, and a process without the run's mark is never signalled.
- **The daemon log names each.** One info line per stopped container (`stopped a container the gate ran`)
  and per signalled process (`stopped a process the gate started in a container`, with the container, pid,
  command line and signal), one warning per engine, container or exec that failed.
- **Gates are provider-independent**, so every account gets this.

## Why

Killing a gate's process group ends the `docker compose exec` client on the Mac but never what it started:
the engine keeps the exec running in the container. A timed-out Ampsio gate left `run_tests` and four pytest
workers running against the project's database, and the rerun started a second pytest beside them. The
engine's exec instances carry no env of their own and their pids are in the engine VM's namespace, which
the daemon can't signal; a mark in the processes' env is something a command run inside the container can
find with `/proc` alone.

## Limits

- A gate that calls docker by absolute path, or a container command that clears its env, is not marked.
- A container with no `sh`, `tr` or `grep` can't run the signal script; the failure is logged.
- Lane sessions don't mark their `docker compose exec` yet; their shells' processes in containers outlive a
  killed command the same way.
