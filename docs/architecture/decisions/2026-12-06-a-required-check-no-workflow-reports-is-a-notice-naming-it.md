# A required check no workflow reports is a notice naming it, and a CI fix reads the jobs behind its check

- **Date:** 2026-12-06

## Decision

- **A pull request held for a check that never comes says so.** The pull request watch
  (`apps/daemon/src/delivery/pr-watch.ts`, `followUnreported`) follows an open root pull request whose head has
  checks, all finished, while GitHub reports it BLOCKED with the review not what it waits for and no required
  check failing, running or cancelled (`unreportedCheckState` in `delivery/required-check-missing.ts`).
  `UNREPORTED_CHECK_MS` (15 minutes) after its last check finished, it reads the base's required contexts
  (`Gh.baseRequiredContexts`: every ruleset rule on the branch and its classic protection, both readable without
  admin rights, through the conditional GET) and, when some name no check on the head, sets one warning batch
  notice, `required-check-missing`, naming them and the fix: land the workflow that reports them on the base, or
  drop them from the base's required checks. Its record is the head, so the rules are read once per head with
  the notice up, and at most every 15 minutes without it. It goes when the pull request stops waiting that way
  (it merges or closes, can merge, conflicts, or a check runs or fails). A head with no check at all stays with
  `checks-never-started`.
- **It is a notice, not an Inbox card** (`decisions/2026-10-31-notices-not-cards.md`): 10db can act on no
  answer to it, the fix is on GitHub, and the task's card and drawer already show it, as they show the
  `pull-request-merge` notice when a repository's auto-merge setting is off.
- **A CI fix reads the failed jobs of each failing required job's run** (`withRunFailures` in
  `delivery/ci-fix.ts`, `Gh.runFailedJobs`: `gh run view <run> --json jobs`), one read per run, within the same
  cap of eight logged jobs. A required check that only reports others (an aggregate job such as `ci-ok`) has a
  log naming no cause; the jobs it waited on are logged after it, each saying which required check it failed
  behind, and the fix is titled and checked by the required check's name.
- **A fix lane is told how a test budget reason reaches the pull request** (`ciFixDescription`): a
  `Test-budget: <reason>` line in a commit message, which the push copies from the branch's commits (merges
  left out) to the end of the pull request's body (`addTestBudgetTo` in `delivery/ship.ts`).

## Why

A ruleset requiring a context the base's workflows never report (a job renamed, or a workflow that never
landed) leaves a pull request BLOCKED for ever: `gh pr checks --required` lists nothing, `checks-never-started`
looks only at a head with no checks, the stalled auto-merge rule needs CLEAN, so the task never reached Done and
10db raised nothing. The rules are read only after the wait, so a round costs no extra call for a pull request
that is moving. A card per pull request was turned down: the builder's one fix on GitHub clears every pull
request at once, and a card would ask for an answer 10db cannot act on.

An aggregate required check fails with "a job ended 'failure'" and nothing else, so a fix lane that read only
the required jobs' logs saw no cause and spent its attempts. Reading the whole run's log
(`gh run view --log-failed`) was turned down for the jobs list: it names each job, keeps each log bounded as
the existing staging does, and reuses the job log reader.
