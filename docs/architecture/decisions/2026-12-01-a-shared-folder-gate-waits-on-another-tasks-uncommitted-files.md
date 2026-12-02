# A shared folder's gate waits on another task's uncommitted files instead of failing the run

- **Date:** 2026-12-01

## Decision

When a run's step check fails in the project's own folder and its output names only files another writing task
claims and left uncommitted there, the run is not sent back and loses no attempt. It stays Verifying, shows a Gate wait that
names the other task and the files (`QueueWaits.gateFiles`), posts one notice on its task, and the check runs
again once none of those files is uncommitted any more (polled every `GATE_FILES_POLL_MS`, on the injected clock).

- The classification (`runner/gate-foreign-failure.ts`) is conservative. The held files must be named in the check's
  output or its failing steps' logs, none of the run's own files may be named, and every failing test file must be
  foreign. Anything else, or anything it cannot tell, is the run's own failure and counts as before.
- The run's own files are those of its own commits (`runCommits`); foreign files are the folder's changes less
  those and less secret files. A path the builder edited before the task started is foreign too.
- A wait needs an owner that can settle the files (`runner/gate-foreign-owner.ts`): another run in the project's
  own folder whose active claims cover a held file and that can still write (starting, running, handing off,
  waiting on a person, paused on a limit, recovering or taken over). A queued, held or verifying run cannot, and
  two held gates naming each other would wait forever, so none of them is an owner. With no owner (dirt nobody
  claims, the task's start dirt, a run that has stopped writing) nothing is known to settle the files, so the
  failure counts as the run's; the wait ends the same way when its owner stops writing. A stop ends the wait: a
  cancel cancels, a shutdown leaves the run Verifying for recovery.
- A gate that fails because the dev stack's source differs from the checkout's ("source differ before generation")
  is an environment refusal and is held like "start make watch" (`verify/gate-hold-rule.ts`), not counted.
- No provider session is involved: the gate, the file read and the wait are daemon work, so a Claude plan, Claude
  through Bedrock or an API key, and a ChatGPT/Codex plan behave the same.

## Why

On Ampsio, lanes sharing one folder failed "The gate failed 4 times" on lint errors in files a different lane had
changed and not committed: the project's `make check-changed` scopes by the working tree, so it reads every lane's
edits. The run could not fix files it never touched, and each failure used an attempt.

Turned down: handing the check the run's own files (the command is the project's, and 10db cannot rewrite it);
failing the run with a card (it burns attempts for something that clears by itself). This coordinates 10db's own
writers sharing a folder; Claude Code has no analogue, because it has one writer.
