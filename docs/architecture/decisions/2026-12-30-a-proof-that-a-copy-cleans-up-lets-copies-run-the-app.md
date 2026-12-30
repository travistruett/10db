# A proof that a copy cleans up after itself lets copies run the app

- **Date:** 2026-12-30
- **Amends:** `decisions/2026-12-08-a-committed-10db-json-names-a-projects-actions-and-wins-over-settings.md`, for when
  a file that names `app` turns Copies Run Their Own App on

## Decision

- **A file that names `app` turns Copies Run Their Own App on** when there is a teardown from either source, as before, or
  when a setup run proved the file's commands: a copy started the app, loaded its first page and left nothing behind.
- **The proof is kept with the file** (`ProjectFileSnapshot.provedAt`). It stands while the file's commands are the ones it
  ran, through the proofs that run again as the base moves. A changed command drops it until it is proved. So does a later
  run that finds a copy would touch the builder's own stack or leaves something behind; a run in which the app only fails to start does
  not.
- **A proof counts once the base has all it ran.** A repair that also changed another file, such as a `Makefile`, proves
  the app only with that change, and copies are cut from the base. Until the base has it, the switch stays off.
- **The proof counts as the last run** of each command the file names, so App Preview doesn't say a proved command was never
  tried.
- **Nothing is written into the teardown.** Settings says the sign-in and the teardown are not needed when setup found so.
  A pull-request batch still gets a copy id only with a Teardown Command
  (`decisions/2026-12-06-a-pull-request-copy-needs-a-teardown-command.md`): the proof says a copy leaves nothing
  running, not that the project's commands act on a copy's own databases.
- An open pass keeps the switch as it stood when the pass opened.

This is the daemon's work, the same on every kind of account.

## Why

A project whose app needs no cleaning up was told it was set up and, in Share for Review, that 10db didn't know how to start it.
The teardown stood in for a question setup answers directly: does a copy leave anything behind? The switch was visible, not inferred,
because an unproven start command that ignores `PORT` can restart the builder's own stack. A proof is that check made.

Turned down: the switch on for every project, which runs commands nobody has tried in a copy; drafting a teardown that does
nothing, which would tell the judge the project's database commands are a copy's own; and a sharing rule apart from the
switch, which would leave two answers to whether a copy can run the app.
