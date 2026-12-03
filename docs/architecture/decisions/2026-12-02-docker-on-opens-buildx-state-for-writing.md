# Docker on opens buildx's builder state for writing, and the CLI's user installs for reading

- **Date:** 2026-12-02
- **Amends:** `decisions/2026-11-08-a-project-turns-docker-on-for-its-gate-and-lanes.md`

## Decision

With a project's Docker switch on (`sandbox/docker-access.ts`, `DockerAccess.writes`):

- `~/.docker/buildx` opens for reading and writing in the gate's profile (srt) and every lane's (Claude Code's
  `allowWrite`, which Codex's `permissions.lane.filesystem` is built from), by the path as written and under the real
  path of `~/.docker`. It is opened whether or not it exists yet: buildx makes it on its first build. A read-only
  session gets no Docker access, so nothing opens for it.
- A `buildx` that is itself a link is not opened, for reading or writing, and its target is never resolved. Builds
  fail in that project's gate and lanes until it is a directory again.
- These open for reading too: OrbStack's no-admin install (its `~/.orbstack/bin/docker` link, and a bundle in
  `~/Applications/OrbStack.app/Contents/MacOS/xbin`, where its plugin links in `~/.docker/cli-plugins` point) and
  Docker Desktop's user install, `~/.docker/bin`.
- `findDocker` (`environment/system-check.ts`) looks in `~/.orbstack/bin` after `~/.docker/bin`, so Settings' system
  check and the lane browser's port owner find OrbStack's docker there.
- `config.json` stays read-only. Of `~/.docker`, `config.json`, `cli-plugins`, `contexts`, `bin` and `buildx` open, and
  nothing else.

## Why

- `docker build` and `docker compose build` failed in every Docker-on gate and lane, on Docker Desktop and OrbStack
  alike: `ERROR: stat ~/.docker/buildx/instances: operation not permitted`. buildx reads its builder state (`current`,
  `instances`, `refs`) on every build and writes it (`activity`, `refs`). The earlier record's "not verified here"
  flagged buildx.
- The directory holds builder state, not credentials: registry `auths` live in `config.json`, which stays read-only.
- A lane can now rewrite buildx state, which could point a later build at another builder. The daemon never runs buildx:
  its own Docker use is `findDocker`'s version probe and the engine socket over `node:http`, so lane-written state steers
  no command outside a sandbox. Docker on already reaches the whole host through the socket.
- `buildx` is the one Docker grant whose own path a lane can write: a lane can remove the directory and put a link
  there (to `~/.docker`, `~/.ssh` or the home folder). Following it would let a lane choose what the next Docker-on
  profile opens, of any project, with no docker command for the judge to weigh; Codex's permissions resolve a link
  too. So the grant is built from the real path of `~/.docker`, which no lane can replace, and a linked `buildx` is
  left out whole.
- Turned down:
  - Opening `~/.docker` whole: it holds `config.json`'s credentials and anything a credential helper keeps beside it.
  - `BUILDX_CONFIG=<tmpDir>/buildx`: it drops the builder the builder chose with `docker buildx use` and their build
    history, so lane builds would differ from theirs.
  - Passing the builder's `BUILDX_CONFIG` or `DOCKER_CONFIG` through: both name directories the CLI reads plugins and
    state from.
- `~/.docker/bin` is read under fixing a class of defect once: `findDocker` already looked there, and the profile did
  not open it. Its CLI binaries are links into `Docker.app`.
- The OrbStack user-folder bundle is named rather than read from the link's target, so the reads stay a fixed list.
