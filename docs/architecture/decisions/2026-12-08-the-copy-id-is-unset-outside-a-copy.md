# The copy id is unset outside a copy, for app commands as for every other command

- **Date:** 2026-12-08
- **Amends:** `decisions/2026-12-07-one-app-command-per-intent-proven-in-a-copy.md`
- **Amended by:** `decisions/2026-12-08-an-app-command-is-told-its-place.md`, for how a command tells a copy from the folder

## Decision

- A start, sign-in or teardown command run in the builder's folder gets no `TENDB_COPY_ID`: the variable is
  unset, as it already was for every gate, lane and MCP server outside a copy. In a copy it is the copy's id,
  never empty. `PORT` and `TENDB_APP_URL` are unchanged.
- The amended decision's "set but empty, so a `set -u` script still runs" is withdrawn. The folded commands
  that decision's migration wrote test `${TENDB_COPY_ID:-}`, which reads unset and empty alike, so they run
  unchanged.
- When pictures cannot sign in, the Slack and Linear lines name the failure in one sentence of the closed set
  a lane reads (`laneSignInProblem`) and, for a failed command, say its output is on the Inbox card. The
  output itself goes only to the card and, masked, the daemon log.

## Why

Two rules held at once: app commands got the id empty, everything else got it unset. A project's scripts run
under both, so the only safe test was one that reads the two the same. Ampsio's Makefile tells a copy by
whether the variable is defined (`$(origin TENDB_COPY_ID)`, and its `gate.sh` by `${TENDB_COPY_ID+1}`), which
is right for gates and lanes; on the empty value its folder sign-in took the copy path, looked for container
`amps-web-` and failed every 15 minutes for days. Unset is the one state that `ifdef`, `$(origin)`,
`${X+1}`, `${X:-}` and `[ -n "$X" ]` all read alike. A `set -u` script that reads the variable bare now stops
with "unbound variable" in the folder: a loud failure on the first run, where empty failed quietly down the
wrong path, and such a script already had to handle unset to run as a gate.

The Slack line said only that the browser could not be signed in, and the daemon log only the exit code, so
the cause sat on one Inbox card. Naming the sentence and the card in the post says where to look. The output
stays off Slack and Linear for the reason lanes never read it: it is whatever the command printed.
