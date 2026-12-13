# A rerun check passes only when GitHub shows its new job passed

- **Date:** 2026-12-12
- **Amends:** `decisions/2026-11-25-a-failed-required-check-is-rerun-once-before-a-fix.md`

## Decision

A check 10db ran again **flaked** only when GitHub lists, for each rerun check, a passed job with its name,
a job id the rerun did not see, in a run that was rerun, and at least as many such jobs as were run again. A
check that is missing from the read or listed as skipped has not passed, and neither has another run's job
of the same name.

- Without that proof the head waits for `CHECKS_START_MS`. After that the head's notice says the rerun is
  unconfirmed. The record stays `rerun`, so a later failure still starts the fix once and a later pass is
  still counted once. 10db does not rerun the head again, and merge policy is unchanged.
- An unconfirmed check holds nothing back: another required check that fails on the head gets its fix.
- The read that finds the pull request merged can settle a rerun as flaked too: GitHub may merge it before
  an earlier read shows the pass. This reads nothing more from GitHub.
- A flake on a head 10db did not rerun is counted only when a passed job of the check's name shows up that
  had not passed or been running when it failed.

## Why

A required aggregate such as `ci-ok` is absent while the jobs it needs run again. A sibling check was still
listed, so "nothing of this name fails" read as a pass: 10db called `ci-ok` flaky while GitHub had no result
for it and still blocked the merge.

A job's run belongs to one commit, so a job of a rerun run is a result for the head that was rerun. A new
workflow run on the same head (an edited title, say) is not counted for a check 10db ran again: counting one
flake too few is better than reporting a pass that did not happen.
