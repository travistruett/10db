# App setup turns Docker on for a project whose base has a compose file

- **Date:** 2026-12-10
- **Amends:** `decisions/2026-11-08-a-project-turns-docker-on-for-its-gate-and-lanes.md`

## Decision

- When a setup run starts (not a repair's go-on) and the commit Notice reads (origin's base, else the local base of
  a project with no origin) holds a compose file, 10db turns the project's Docker switch on with `autoEnableDocker`,
  the same write and `ProjectChanged` event as its other automatic turn-on. The run records `dockerTurnedOn`.
- It raises no card: the checklist says so on the Copy row. A builder who turned Docker off by hand
  (`sandbox_docker_opt_out`) is never overridden, as before.

## Why

A compose project's copy cannot start its stack without Docker, so the setup would fail on a refusal and ask the
builder to flip a switch they would flip anyway. The file that calls for it is in a commit no lane can write, so a
lane cannot cause the switch to turn on. The earlier decision turns it on only when a gate command is seen to call
docker; a compose file is the same evidence for setup.
