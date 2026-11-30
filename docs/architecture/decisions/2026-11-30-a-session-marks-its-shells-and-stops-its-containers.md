# A lane session marks its command shells and stops the containers it started

- **Date:** 2026-11-30
- **Amends:** `decisions/2026-10-30-stop-what-a-lane-session-started.md`

## Decision

- **Command shells carry a mark only the session can open.** The env file Claude Code sources in each
  command's shell (`CLAUDE_ENV_FILE`, sealed in the files root and readable only by this session's profile)
  opens itself on fd 9 as its first line: `if [ -r '<file>' ]; then exec 9<'<file>'; fi`. The guard keeps a
  shell that can't read it running: in POSIX sh a failed `exec` redirection exits the shell. In sh, bash and
  zsh a job inherits fd 9, and neither `nohup` nor `setsid` closes it. The env file joins the temp dir in
  the process watch's `places`, as written and by real path. So the orphan rule (a child of launchd, started
  since the session began, holding one of those paths, read once with `lsof`) names
  `nohup pnpm dev > dev.log 2>&1 &` in the checkout. The watch reads no process environment.
- **Containers the session started are stopped, or named.** With the project's Docker switch on, the end of
  a turn (`endJobs`) and of the session (`endProcesses`) lists the running containers over each engine
  socket (`node:http`, never the docker CLI). This runs after the process watch, whether or not the watch
  failed. A container counts as the session's when both hold:
  - it was created since the session started (`endProcesses`) or since `markOwn` (`endJobs`), with 2 s
    slack for the engine's clock;
  - it is tied to the session's ground by a bind-mount source (`/host_mnt` stripped) or by the compose label
    `com.docker.compose.project.working_dir`.

  Then:

  - **Stopped** (`POST /containers/{id}/stop?t=5`, never removed): one tied to the temp dir, or to the
    checkout when that is the session's own copy (a batch's `copyId`, or a checkout under `worktreeRoot`).
  - **Named in one log warning** and left running: one tied only to a checkout in a shared folder (Your
    folder).
  - An engine that can't list or stop is logged once per session, and nothing else happens.

- **Every provider runs the container part.** Codex lanes use the same `LaneSession`. Their shells source no
  env file, so a Codex lane's `nohup` job is not marked yet; a follow-up task closes that.

## Why

The earlier decision's known gap was a job that leaves the session's tree, its groups and its temp dir
within one sample: `nohup … > dev.log &` in the checkout, or `setsid`. Such a job kept the lane's writable
profile after the session. The mark needs no process environment and no new grant: the file is already the
session's own. The rule already names launchd's children by the paths they hold, and only this session's
processes can open that file, so holding it is sound evidence.

Containers live in the engine, outside every process tree, so no process rule can find them. The docker CLI
reads `~/.docker` and a `DOCKER_CONFIG` the lane may set, so the daemon talks to the socket itself. Stopping
rather than removing keeps the change undoable (`docker start`).

The builder runs `docker compose up` in Your folder too, and a chat session works there. A container tied
only to that folder could be the builder's, so it is named, not stopped.

Turns use the mark time, not the session start: a Docker-based MCP server the session started before its
first command must run on until the session ends.

Turned down:

- Reading each orphan's environment for a session id: it reads other processes' secrets.
- Running the docker CLI: it reads lane-writable config.
- Removing containers: removal can't be undone.

## What remains

- A process that closes every inherited fd (a classic double-fork daemoniser) still escapes.
- So do `launchctl submit` and `open -a`, which start outside the tree; the lane profile is expected to
  refuse them, and a follow-up proves it.
- A Codex lane's shells carry no mark.
- A batch's lanes share one copy under `worktreeRoot`. A container another lane of the batch started in the
  same window, tied to that copy, can be stopped by this session's end. It can be started again.
- A container named in a shared folder is told only to the daemon log, not to the builder.
- A script that reuses fd 9 drops the mark for its own subtree.
