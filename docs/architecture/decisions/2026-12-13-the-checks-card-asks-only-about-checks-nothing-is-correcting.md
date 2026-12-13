# The checks card asks only about checks nothing is correcting

- **Date:** 2026-12-13
- **Amends:** `decisions/2026-11-25-a-failed-required-check-is-rerun-once-before-a-fix.md`

## Decision

The "Pull request checks failed" card asks the builder to fix a failing check only while nothing of
10db's is correcting it. The pull request watch decides the card after the round has started its
reruns, fixes and waits (`delivery/checks-card.ts`).

A failing check is being corrected while one of these holds:

- 10db waits on its rerun.
- A CI fix made for this very head names it (`ci_fix_checks.<fix batch>`), the fix batch is `CUTTING`,
  `OPEN` or `SHIPPING`, and the latest run of each of its tasks is at work: starting, running or
  verifying; done with no card waiting on the builder; or queued and able to start: its account not
  paused, the day's ceiling not reached, and no claim it waits for held by a run that isn't at work.
  A claim wait behind a running task, or behind 10db moving a finished run's work out of Your folder,
  is ordinary; one behind a failed, finished, held, waiting or paused run is not
  (`Scheduler.waitsOnBuilder`, followed through queued holders).
- The pull request waits on another's fix of the same failure, and that fix is at work, or pushed with
  its checks pending, or merged and asked into this pull request.

Anything else corrects nothing: a failed, held, paused, cancelled or waiting run, a fix made for
another head, a fix made before the checks were recorded, a job whose log the fix never read.

- While a CI fix corrects a check, the root batch's tasks show the `checks-being-fixed` notice with the
  check, the head, the link and the fix. The CLI prints the same line. A rerun keeps its own notice.
- A card already open drops the checks a correction takes on, and is withdrawn when none are left.
- A check is asked about once its correction stops, also after a restart (`ci_checks_told.<root>`
  holds what the failing spell has already asked about). A check the builder was asked about is not
  asked again while the spell lasts, so a dismissed card stays dismissed.
- A stop (`ci_stopped`) keeps its own card and pending notice, unchanged.
- Reruns, fix budgets, waits, the base's card and every gate are unchanged.

## Why

The card told the builder to fix and push while 10db's own fix of the same check was running, so
following it meant two writers on one branch. The card is a status card: it never pushes a
notification, but it is in the CLI's inbox list and posts an Activity notice.

Ownership is stored rather than held in memory, because a restart between the rerun and its failure
left the spell with no card at all. Turned down: keeping the card and rewording it while a fix runs,
which keeps an inbox entry that asks for nothing and needs a second notice when the fix stops.
