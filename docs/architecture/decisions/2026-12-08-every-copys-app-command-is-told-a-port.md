# Every copy's app command is told a port, a lane's copy the one its id names

- **Date:** 2026-12-08
- **Amends:** `decisions/2026-11-25-a-copys-pictures-come-from-its-own-app.md`,
  `decisions/2026-12-07-a-pull-request-copys-pictures-come-from-its-own-app.md`
- **Amended by:** `decisions/2026-12-07-one-app-command-per-intent-proven-in-a-copy.md`, for the Copy App Command it names
- **Amended by:** `decisions/2026-12-22-a-copys-port-stays-below-what-linux-hands-out.md`, for the range of a local or
  pull-request copy's port

## Decision

The project's app start command, where copies run their own app (`copyStartCommand`), runs with `PORT` and `TENDB_APP_URL` set in every copy, not only a pass's:

- **A pass's copy** keeps the free port 10db picked and stored (`passes.app_port`).
- **A local or pull-request copy** gets the port its copy id names (`copyAppPort`: 20000 plus the id, as a
  number, modulo 20000). Nothing is stored: the same copy reads the same port on every run and after a daemon
  restart, so a second run finds the app the first one started. Its pinned Teardown Command is given the same
  port.
- **The printed address still decides.** 10db shoots the origin on the command's last line, so a command that
  picks its own port and ignores `PORT` works as before.

This is the daemon's work, the same on a Claude plan, through Bedrock or an API key, and on a ChatGPT/Codex plan.

## Why

One setting was run under two contracts. Copy setup tells its agent that its commands run with `PORT` and
`TENDB_APP_URL` set and to save a command naming `$PORT`; a local or pull-request copy then ran that saved
command with neither. Ampsio's command starts `set -eu` and reads `$TENDB_APP_URL`, so in a pull-request copy
it exited 1 (`TENDB_APP_URL: unbound variable`), and since a pull-request copy is never pictured in the shared
app, its tasks posted "No before and after pictures: there is no app to shoot."

A port read from the id was chosen over a stored free port: a stored one needs a column on two tables, and a
free-port probe cannot tell a port held by this copy's own running app, which a repeat run must reuse, from one
held by a stranger. The cost: two standing copies can name the same port (one chance in 20,000 a pair), where
the second copy's command finds the first's app answering; and a port another program holds fails the command,
which is logged and leaves that copy without pictures. The range sits below the ports the system hands out,
where a pass's port and the daemon's come from.
