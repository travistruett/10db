# A pass's QA step drives the pass's own app through the runtime, and starts nothing

- **Date:** 2026-12-11
- **Amends:** `decisions/2026-12-08-a-qa-lane-reaches-the-runtimes-app.md`

## Decision

A QA step of a pass asks the app runtime for its task's app, as a QA step in a local or pull-request copy does.
The runtime holds the app the pass runs; it never starts, stops or restarts it.

- The step asks when its pass's copy is ready with an app answering at an address, whether the project's app start
  command or its preview serves it, and, as other copies do, when the project's copies run an app. A pass whose app
  is not up gets the runtime's sentence and the step checks by reading.
- The step has no copy app command, `PORT` or `TENDB_APP_URL`, and its brief says the pass runs the app and the
  builder watches it too.
- The lease carries the ledger the pass keeps for its app's processes, read when the lease is made, so the lane
  browser's runtime app rule applies unchanged. An app in containers is not in that ledger and is reached by the
  compose rule, since its stack runs from the pass's copy, which is the step's copy.
- A pass app with no ledger (a machine where processes can't be watched) is not held, and the step checks by
  reading.
- If the pass restarts its app while a QA session runs, the new processes are in a new ledger that the session
  does not have, so its browser is refused for the rest of the session.
- Pass setup sessions, and lanes with no sandbox, are as they were.

The same on a Claude plan, through Bedrock or an API key, and on a ChatGPT/Codex plan: the hold is 10db's work.

## Why

A pass's QA step ran the copy app command on the pass's port, which started the app a second time beside the one
the builder watches. The runtime already knew where a pass's app answers; what it lacked was proof of who listens
there, which the pass's own ledger gives. Following a restart's new ledger inside a session was left out: the
refusal is the safe direction, and the ledger a session may trust stays fixed at its start.
