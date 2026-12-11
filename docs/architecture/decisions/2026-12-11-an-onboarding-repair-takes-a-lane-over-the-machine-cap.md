# An onboarding repair takes a lane over the machine cap, as work the builder watches

- **Date:** 2026-12-11
- **Amends:** `decisions/2026-12-02-work-the-builder-watches-takes-a-lane-over-the-machine-cap.md`

## Decision

An onboarding repair's task (`tasks.onboarding_project_id`) is admitted as a pass's copy setup is: it starts
when the daemon-wide lane cap is full, it is left out of its project's `maxLanes`, and in the scheduler's
line it comes after runs the builder sent with Run Next and before the background queue. As other watched
work, it starts while the Mac is held for load alone. The account's lane limit and every other hold still
apply.

## Why

The builder is on the onboarding card waiting for the repair, as they are for a copy's setup. Read as
background work, it could sit behind the whole queue.
