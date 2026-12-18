# A QA step starts the app in a pull-request copy, and is told the copy's port

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-12-01-frontend-work-gets-an-agent-browser-qa-step.md`,
  `decisions/2026-12-07-a-pull-request-copys-pictures-come-from-its-own-app.md`
- **Superseded by:** `decisions/2026-12-08-a-qa-lane-reaches-the-runtimes-app.md`

## Decision

A QA step of a task in a pull-request copy may run the command that starts the project's app in a copy (its app start command, where copies run their own
app), exactly, as one in a local
copy or a pass's copy may: its brief names the command and the guard lets that one writing command through. A
project whose copies run no app is unchanged, and QA there checks by reading.

A QA step that may run the command, in a local or a pull-request copy, has `PORT` and `TENDB_APP_URL` set in its
shell to the copy's own port (`copyAppPort`), the port the copy's pictures and its teardown are told. A QA step
in a pass's copy gets the port 10db picked for the pass's app instead, or neither variable while it has none: a
command run on another port would start the pass's stack there and end the preview the builder watches. No other
session of a lane gets them. This is the daemon's work, the same on a Claude plan, through Bedrock or an API key,
and on a ChatGPT/Codex plan.

## Why

A task's step GIF is the replay of a story a session reported with `report_pages`, and the QA step is the one
asked to report it after driving the change. In a pull-request copy QA was told the project had no app command,
opened the shared app, was refused it (it is another checkout's stack) and approved by reading: no story, so no
GIF, on every task of a project that delivers by pull request. It was held back while a pull-request copy started
no app; since its pictures come from its own app, the app is started there anyway and the pinned teardown stops
it.

Without the port, a command written for it fails at once: a lane's shell had `PORT` and the app address removed,
so a command that reads them (`set -u`) could not run from QA in any copy, though the same command ran for the
copy's pictures.
