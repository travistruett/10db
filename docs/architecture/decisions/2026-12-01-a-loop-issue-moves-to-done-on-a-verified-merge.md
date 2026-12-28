# A loop issue moves to Done in Linear only when its whole chain landed verified

- **Date:** 2026-12-01
- **Amended by:** `decisions/2026-12-24-the-inbox-holds-only-what-is-the-builders-to-decide.md`, Drop on the unproven card

## Decision

In a project that runs a Linear project to done (`projectLoop`), an issue moves to Done when its whole follow-up chain
landed verified, and to review otherwise.

- **Done means merged to main, and read.** Deploying is the project's own pipeline and no status waits on it. The
  chain is verified (`acceptance/verified.ts`, `chainVerified`) when some task landed, no task is open, the task with
  the newest landing is verified, and every landing that is not verified was followed by a later task that is not
  cancelled. A run is verified (`isVerified`) when its newest gate passed, every Review and QA step approved, and
  every criterion a session could prove is accepted by the builder or was read as proved. An unread run (no
  acceptance row, or a send-back as the newest), an unread, unproven or product-call criterion, and a review rejected
  at its limit each keep the issue at review. An open product call holds the issue at review, never the run.
- **10db owns the issue's status until Done.** The builder's note steers nothing for a loop issue, in code
  (`ReporterRun.loop` makes the guard allow only 10db's pick) and in the reporter's brief. A started status a person
  or GitHub set since 10db's last set (`ownsStarted`) is moved anyway, so a move to In Review doesn't strand an issue;
  an issue already in a completed type is left alone.
- **A landing's step is Done or review.** `loopLandedStep` replaces the convention's landed step: the team's Done
  status (`doneStatus`: the completed status with the lowest position, else the one named done, else the only
  completed one) when the chain is verified, else the convention's review step or the default review move. A team
  with several unnamed completed statuses has no Done to name, so a verified landing moves nothing.
- **An issue of another Linear project counts.** A loop task is one whose project has a loop and whose chain holds
  an issue link, whichever Linear project the issue is in. Which issues belong to the loop is the sync's to settle.
- **An answer that makes the chain verified moves the issue at once.** A builder's Accept or Drop on an acceptance
  card, and Drop on the unproven card, queue a check of the issue (`queueIssueCheck`, a `reconcile` row for the link
  holder), and the daily check reads the whole chain, so a missed check is made up.

## Why

Linear's Done is what the builder reads as finished. Moving it on a landing alone would call an issue finished while
a criterion was unread or a product call open, which is the gap the loop closes. Reading only verified runs means a
gap never counts as proof, and keeping the note out of status means the one writer that knows the chain decides.
Turned down: moving to Done on any merge (hides open follow-ups), and holding the run for a product call (the run
lands whichever way the card is left, so only the issue waits).
