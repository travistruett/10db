# A file the run's session could not have written is not the run's, and costs it no attempt

- **Date:** 2026-12-03
- **Amends:** `2026-11-20-a-session-leaves-another-writers-edits-uncommitted.md` (a file the session could not have written needs no `leaveUncommitted`)

## Decision

When a write step's check in the builder's own folder finds uncommitted paths in the run's claims,
`verify` splits them by modification time (`splitByWriter`, lstat only, read to the millisecond)
against when the run's last session could have written a file. The runner follows each session on the
system clock, which stamps file times and every adapter's calls alike (`SessionWrites`,
`runner/session-writes.ts`). The session may have written a file modified:

- before it started (not its to judge: the task's start dirt and the relaunch rule below cover it);
- while one of its calls that may write ran, from the call's own `startedAt`, less 2 s for file
  systems that keep whole seconds and an adapter that sees a call late, to when its finish was
  reported. `mayWriteFiles` counts any call but a denied one, a read, a search, a web fetch, or one of
  10db's tools that writes nothing, such as `commit`, `complete_step` and `ask_human`;
- while commands it left running ran (`background_tasks`);
- for a file one of its edits named, at any time up to that edit's finish.

Nothing of the session writes after it ends: 10db stops its processes then. A file modified at any
other time, such as after the lane's last commit while it ran no call, between two of its calls, or
after it ended, is another writer's. 10db records it in the task's `task_start_dirt` as it stands now
(`setAsideTaskPaths`, an entry with a fingerprint and no `leftBy`), posts one Activity notice
(`written-by-another:<workstream>`) naming each path with its write time and the project's other
unfinished runs, and does not count it. A further write to the same path changes its fingerprint, so
it is judged again. When nothing else is left the step goes on to its check; a file the session may
have written, or one with no readable time, is sent back as before.

The same split runs when the run launches again (`setAsideWritesBetweenSessions`), before 10db brings
in its base or puts back its saved work, against the session before, so a file another writer left
between two sessions is set aside then.

After a restart the runner has no record of the session's calls, so `verify` counts only a file
modified after the session's `ended_at` as another writer's, and the relaunch sets nothing aside. A run
with no ended session, and any run outside the project's own folder, keep the old reading. The
claim-yield and mid-session reads of `claimedChanges` are unchanged. Every account kind reads the same:
the spans come from the adapters' common call reports (`ToolCallView.startedAt`, `durationMs`,
`status`) and `background_tasks`, which Claude and Codex sessions both send.

## Why

Two Ampsio tasks failed `retry_limit` on 2026-12-03 although every commit had succeeded: files other
writers changed in the run's claims were charged to the run, and a round is free only when a session
of the run called `report_deviation` with `leaveUncommitted`, which a session that has ended cannot do.
The session's end, and then its last call that may write, were both too late a cut-off: the
13:47:35Z write came 12 s after the lane's last commit, and a lane that runs `git status` or `git log`
after committing moves either cut-off past it. A shell write is in no edit log, so who wrote a file
can't be read from 10db's records; when the session could have written one can.

Turned down: charging only paths in an edit-tool log (a lane's shell writes are in none, so its own
uncommitted work would go unsent); a snapshot of the claims at the lane's last commit (the session's
own later edits would be judged another writer's).

## Who writes Your Folder while a lane holds it

Yes, more than the holding lane writes it:

- **10db's step check.** `verify` runs the project's check in the run's checkout
  (`projectAtCheckout(project, checkout)`), which in Your Folder is the builder's folder, once a
  session ends with nothing uncommitted. Ampsio's check generates in the dev containers (its "source
  differ before generation" refusal, `verify/gate-hold-rule.ts`).
- **The builder's processes**: a dev stack (`make watch`) and its generators, an editor, a terminal
  takeover or an attended chat (`2026-11-15-a-chat-writes-under-the-folder-hold-and-10dbs-writers-keep-it-alone.md`).
- **A process a lane started in the dev containers.** Stopping a lane's `docker compose exec` client
  left the exec running in the container (`2026-11-30-a-gate-marks-and-stops-what-it-starts-in-containers.md`,
  Limits), writing into the folder through the bind mount after the lane had moved on or ended. The
  lane now stops them: its shell's `docker` and `docker-compose` mark each `exec` and `run` with the
  session's run id, as a gate's do, and the session's end (`endProcesses`, which a stop runs too) stops
  what carries the mark in the container. The shell is the agent's on Claude and Codex accounts alike,
  and the marking `docker` leads the PATH in the env file Claude's shell sources and in Codex's shell
  env, so every account kind is covered. A process the session starts by another route (its own
  engine socket call, or a `docker` called by absolute path) is not marked, and a write from one
  that landed before this change is still not told apart from the builder's.
- **10db's git work** under the folder hold: parks, put-backs of saved work, base merges, a pass's open
  and settle.
- Not the lane's `commit` tool: 10db's git runs no repository hook (`core.hooksPath` is `/dev/null`).

The writer at 13:47:35Z, from the code:

- **Not another lane.** Your Folder runs one task's runs at a time (`ClaimKind.Folder`, #1255, merged
  2026-12-03 01:33Z), provided Ampsio's daemon ran that build.
- **Not 10db's step check, nor its regeneration after a base merge.** Both run in `verify` only after
  it found nothing uncommitted (the regeneration at the check's start), and the failing round ended in
  a send-back, so neither ran in it. An earlier round's check had finished, and stopped the container
  work it started, before the next session began.
- **Not 10db's git work**: parks, put-backs and base merges run at a launch or after a run stops, never
  between a session's commit and its `verify`.
- **So a process outside 10db's runner, through the dev stack.** Three generator outputs in one second
  (`ingest/migrations/0014_*.py`, `types.gen.ts`, `zod.gen.ts`), carrying other tasks' changes, are a
  generator chain (migrations, schema, API client) run in the shared containers against their copy of
  the source. It was either the builder's dev stack or a generator a lane started there whose client was
  stopped while the container went on. Which of the two is **not established**: Ampsio's 10db database
  and the Codex rollouts that would settle it are outside what a lane's sandbox may read. To settle it,
  read the lane's `exec_command` calls before 13:47:35Z for a `make` or `docker compose exec` generator
  that timed out or was left running, and whether the builder's dev stack was running then.

Either way this rule sets those files aside, unless one of the session's commands was running at
13:47:35Z.

## Limits

- Another writer's write made while one of the session's calls that may write ran (a long test run, a
  dev server it left running) can't be told from the session's own. It is charged unless the session
  names it in `leaveUncommitted`, and the free-round rule still applies.
- A Claude `Stop` hook that writes the checkout after the session's last call is judged another
  writer's. 10db's own harness hooks write nothing in the checkout.
- A deletion has no time and is charged as before.
- `parkLane` commits every changed path whose claim the run holds, so a file set aside can ride onto a
  parked lane.
- Only the modification time is read: the change time moves with extended attributes the system writes.
