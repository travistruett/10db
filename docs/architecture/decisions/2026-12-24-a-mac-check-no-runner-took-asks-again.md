# A Mac check no runner took asks again by itself

- **Date:** 2026-12-24
- **Amends:** `decisions/2026-12-07-main-reruns-failed-e2e-once.md`
- **Amended by:** `decisions/2026-12-24-main-reruns-any-failed-check-once-then-reports.md`, for which job asks on main

## Decision

When GitHub cancels ci's `desktop` job because no macOS runner took it within 15 minutes, and no other required
job failed, ci asks for that job again, up to three more times. It does so on main and on pull requests from
this repository. The note GitHub leaves on the job ("not acquired by Runner") decides, so a check that failed or
was stopped is left alone.

- The `rerun-desktop` job asks and `ci-rerun.yml` reruns, as for main's failed e2e jobs, which still rerun once.
- A pull request's run is rerun only while its commit is the newest push of an open pull request: a pull request
  keeps one run at a time, so a rerun for an older push would cancel the checks of the newest one.
- A pull request of one of 10db's own tasks (a branch `10db/...`) is left to the daemon, which reruns it already
  (`decisions/2026-11-04-a-job-github-cancels-for-want-of-a-runner-is-rerun-by-the-daemon.md`). A pull request
  from a fork is rerun by hand, since its token can't ask.

## Why

From 2026-12-21 to 24, `desktop` got no runner on the first try in 20 runs. The nine on main were mostly never
rerun, so the app could not install those commits, and the others waited for a person or a session to notice.
Asking again works: 13 of 15 second tries for an arm64 Mac that week got one.

## Rejected

GitHub's Intel Macs (`macos-15-intel`): the app build took 15 minutes against about 7, the macOS tests 138 s
against 50 s with one missing a timing window, and one of the trial's three jobs got no runner either.

## Cost

- Up to an hour of waiting before a shortage shows as a failed check for good, and a rerun of the job for a
  commit main has already moved past.
- A push that lands in the second between the newest-push check and the rerun has its checks cancelled by the
  older run, until someone reruns them or pushes again.
- `ci-rerun.yml` now allows three reruns of any ci run, so main's failed e2e jobs rerun only once because
  `rerun-e2e` asks on the first attempt alone.
