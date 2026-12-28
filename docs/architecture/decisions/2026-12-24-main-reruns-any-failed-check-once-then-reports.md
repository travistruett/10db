# Main reruns any failed check once, then reports at once

- **Date:** 2026-12-24
- **Amends:** `decisions/2026-12-07-main-reruns-failed-e2e-once.md`,
  `decisions/2026-12-24-a-mac-check-no-runner-took-asks-again.md` and
  `decisions/2026-11-04-release-notes-restore-and-main-failures.md`

## Decision

One job of ci, `main-red`, looks at every push to main that a required job left red.

- **First try:** it asks `ci-rerun.yml` to run the failed jobs again, whichever failed. This was only for e2e jobs
  that failed alone.
- **Later tries:** when all that is missing is a job no macOS runner took, it asks again, up to three reruns in
  all, as before. Anything else starts `main-failures.yml` at once, with the run to wait for, since that report
  reads finished runs only.
- A run that only lacked a Mac on every try still opens no issue: the report leaves it out, as before.
- `rerun-desktop` is for pull requests alone, so one run on main is never asked for twice.
- The report also comments when a workflow the open issue already lists has passed and failed again. It used to
  stay quiet until the issue closed.
- The schedule of `main-failures.yml` stays, for the other workflows and for a request that got lost.

## Why

Of main's 199 finished ci runs from 2026-12-15 to 25, 21 were red: 11 had no Mac, 7 were one real break and 3 were
unit or static jobs that passed on the next push. Nothing reran those three, and one left main red for 9.4 hours,
with no commit the app could install.

The report is set to run hourly, but GitHub started it every 8 hours at the median, and 26 at worst.

## Rejected

- **A webhook to the Mac:** it saves a minute or two of a ci run that takes 12 at the median, and needs a public
  address.
- **10db starting a fix as soon as main breaks:** one real break in ten days doesn't pay for it. Weekly breaks would.
- **Requiring up-to-date branches:** landings would go one at a time, about a ci run each, and main took 73 on
  2026-12-18.

## Cost

- A regression that fails only sometimes can get through main once, now in any job and not only in e2e.
- A real break is reported one rerun later than it could be.
