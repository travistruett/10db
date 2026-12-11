# A pull request landing is timed by its required checks

- **Date:** 2026-12-11
- **Amends:** `decisions/2026-12-05-10db-measures-the-check-at-landing.md`

## Decision

A pull request landing records a check made of the required checks on the merged head, and a pull-request project can
have a duration criterion owned by 10db.

- **When it is recorded:** only when the read made with the merge found the required checks passing on the head that
  merged. Otherwise the landing's check is null.
- **The whole duration** is the wall clock from the first required check's start to the last one's finish, over the
  checks that ran. It is null when any check that ran reports no usable start and finish, or none ran. There is no
  partial span.
- **A phase** is one required check's name, with the longest time of the runs under that name. A name whose runs were
  all skipped is a skipped phase. A name with an untimed run, or one longer than a phase name may be, is left out.
- **Ownership follows delivery.** A pull-request project reads its newest pull request landing's check; a local one
  with a gate reads its newest local landing's. A project that changed how it delivers owns nothing from the other way.
  A bound on the whole is owned only when that record timed the whole.
- **The pull request body** says "Measured by 10db at landing" only for a criterion a finished run's last acceptance
  read left to the landing, and the builder has not accepted.

The times come from GitHub, so every provider behaves the same.

## Why

The required checks are what stands between a pull request and its base, so their time is the pull request's
equivalent of the gate's. Wall clock is what the builder waits; summing the checks would count parallel ones twice. A
span over only the timed checks would read shorter than the truth and meet a bound too easily.

A check run again hours later inflates the span. That is accepted for now: telling a rerun gap from a slow queue needs
history the read does not carry.
