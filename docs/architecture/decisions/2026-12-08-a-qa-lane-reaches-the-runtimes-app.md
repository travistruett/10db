# A QA lane reaches the app the runtime started for its copy, and starts nothing

- **Date:** 2026-12-08
- **Amends:** `decisions/2026-12-07-a-qa-step-starts-the-app-in-a-pull-request-copy.md`

## Decision

A QA step of a task in a local or pull-request copy no longer starts its copy's app. Before the step takes its
start slot, the app runtime (`app-runtime/`) holds the task's app as unattended work; the step's lease on it ends
with the session, or when the session never starts.

- The step's brief names where the app answers and tells it to start nothing; its guard no longer lets the copy
  app command through (`qaAppCommandFor` answers null where the runtime holds the app, whether the start came up
  or not), and `PORT` and `TENDB_APP_URL` are not set in its shell.
- Where the runtime cannot hold the app (the budget has no room and work never asks, the app does not start, the
  copy has no app command), the brief says why in the runtime's sentence and the step checks by reading and lists
  what it could not drive under "Not verified here", as it does for a project with no app command.
- A pass's QA step is unchanged: a pass runs its own app.
- The lane's browser reaches the app through a new row of the port rule, after the ledger rule and before the
  builder-app rule. The port taken from the lease's address is owned when every `lsof` listener's process chain
  reaches a member of the ledger the runtime kept for that app, none of the chain is a lane browser, and the
  listener binds loopback; the acceptor probe follows as for any rule. The row needs neither the project's
  localhost switch nor a process of the lane's own ledger, since the lane starts nothing. The ledger path is
  fixed at session start (`PortSession.runtimeApp`) and read at each judgement, so a restarted app is not taken
  for the old one.

The same on a Claude plan, through Bedrock or an API key, and on a ChatGPT/Codex plan: the runtime's hold is
10db's work, taken before the Claude-plan start gate so a long start holds no other session's start.

## Why

A QA lane that starts the app runs a second copy of what 10db's runtime already starts for Open Preview, pictures
and the pass, so memory is counted twice and a lane's sandbox must be allowed to bind ports and run the
project's start command. With one runtime the app is started once, under the memory budget, verified, and kept
until its last holder is done; the lane only needs to drive it. The lane's own ledger cannot own a server the
daemon started, so the browser's reach needs a rule that names the runtime's ledger instead of widening the
ledger rule or the builder-app rule (which accepts any process and is for the builder's own folder).
