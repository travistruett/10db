# The checks card waits for a failed job's own workflow run

- **Date:** 2026-12-13
- **Amends:** `decisions/2026-12-13-the-checks-card-asks-only-about-checks-nothing-is-correcting.md`

## Decision

The "Pull request checks failed" card does not yet ask about a failed Actions job while the same
workflow run still has a job at work: requested, queued, pending or in progress. A job `WAITING` does
not count, since it can wait on a person's approval. The failed check and its link stay on the pull
request's stored status, so Factory shows them throughout.

The evidence is the head's own rollup (`failuresMidRun`, `github/gh.ts`): both jobs' links name the
same run of the pull request's repository. No request is added. Each job is judged alone, so a job of
the same name in another run is asked about at once, and asking about it does not end the first's
wait.

A failure is asked about at once, run or no run, when:

- its link names no run, or another repository's, or the head is unknown;
- the builder has been asked about that job, of that name in that run, in this failing spell;
- a CI fix of this head was made for its name, or the pull request waited on another's fix of it, and
  that no longer corrects it.

When the run finishes, a failure no correction owns is asked about once, even if its name was asked
about for another run or the card was dismissed. Which jobs were asked about and which wait is stored
per failing spell (`ci_checks_jobs.<batch>`), so a restart keeps it. A job is its name and run, since
a re-run gives it a new job id. Ownership, reruns, fix budgets, merges and gates are unchanged.

## Why

A job failed while two others of its run were still going, before the required aggregate job existed.
The required checks read as passing, so nothing could correct it, and the card told the builder to
fix and push minutes before 10db could act on the finished run.

The run is read from the check's link, which both the shared query and `gh pr view` give. Turned
down: deciding from the required checks, which did not list the jobs still running; and holding every
failure while any check runs, which lets an unrelated workflow hide a decision.

A run whose next jobs GitHub has not listed yet (a `needs` chain between two jobs) reads as finished,
and the card is raised then.
