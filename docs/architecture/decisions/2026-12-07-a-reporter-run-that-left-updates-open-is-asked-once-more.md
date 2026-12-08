# A reporter run that left updates open is asked once more before it spends a try

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-11-25-a-linear-update-holds-only-on-sign-in-evidence.md`

## Decision

When a posting run's turn completes with updates still pending and no comment let out for them, the reporter
(`linear/reporter.ts`) sends the same conversation one more message before it settles anything. The message names
the updates still owed, says to call `report_linear_post` again for each and to make every `next` call with
exactly its arguments, and to search by full name for a tool that isn't listed. No try is spent.

- It asks once. A second turn that leaves updates open settles as before.
- It does not ask for a snapshot or match run, when the agent said Linear isn't signed in, or when a run the agent
  writes for shows sign-in evidence (`reachOutcome` is `sign_in`): those rows are held at once.
- The 15-minute deadline covers both turns.
- Each update that is then left open fails with its own reason, in the builder's words
  (`linear/unrecorded-reason.ts`), and a run that ended in error says what the session said. The log keeps the
  run's calls by name, status and error, never arguments, comment bodies or results.

Every provider (a Claude plan, Bedrock or an API key, a Codex plan) gets the same second ask, card words and log.
A Codex account lacks one thing: 10db can't say that its Linear server failed to start.

## Why

The Ampsio project's updates kept failing with "the session ended without recording" and went through on a later
try. That text replaced whatever happened (a refused `report_linear_post`, a refused `save_comment`, a session
error), and nothing was logged, so the failures could not be explained afterwards.

What the evidence names. Before this change, a run that took its updates and ended its turn normally failed them
with "the session ended without recording" in one case only: `reachOutcome` read `reached`, so the run had a
Linear call answered or allowed, and the updates were still pending. Ampsio's Linear server (`linear-ampsio`, over
HTTP) signs in with OAuth (the daemon's log around the failures shows its MCP OAuth status lines), not with a
static `Authorization` header, so `authorizedLinearServer` finds nothing 10db can write with and the run's
`writer` is null. On such a
run `report_linear_post` records nothing: it hands back 10db's comment as a `save_comment` to make, and the
update is recorded only when the guard lets that call out with exactly 10db's text. So each of those failures
was a Codex agent that reached Linear and then ended its turn before a `save_comment` carrying 10db's text went
through. The 02:29 variant ("without calling Linear") is the same agent ending its turn before any Linear call,
with the account's Linear signed in (`reachOutcome`'s `retry`). A later try's fresh session usually finished the
steps, which is why retries cleared it. It is specific to an account whose agent carries the comment; a Claude
or Codex account whose Linear entry carries a key 10db can use gets 10db's own write and can't fail this way.

What it does not name: which step the agent left out (no `report_linear_post`, a refused one, no `save_comment`,
or one whose text the guard refused), or a Linear server that failed to start in the Codex session. The log
around two of the failures (2026-12-08 02:29 and 04:14 UTC, AMP-182) has no `linear-reporter` line, because the
old code logged none. The warning line "a reporter run ended without recording" (component `linear-reporter`)
now names the step on the next failure, and the second ask finishes the run when the agent merely stopped.

One more turn in a session that has already read the issue is cheap, and finishes a run whose agent stopped part
of the way. It can't write a comment twice: a row is recorded before its comment goes out, and only pending rows
are asked for.

Turned down:

- **Loosening the guard's exact-text match** for an account whose agent carries the comment. The text 10db built
  and scanned is the only text that may leave.
- **Retrying sooner.** It spends a try and starts a new session that reads everything again.
