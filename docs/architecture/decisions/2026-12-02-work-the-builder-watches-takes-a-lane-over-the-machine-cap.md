# Work the builder watches in the UI Workbench takes one lane over the machine cap per pass

- **Date:** 2026-12-02
- **Amended by:** `decisions/2026-12-25-the-copy-setup-agent-is-removed.md`, for the copy setup task
- **Amends:** `decisions/2026-11-14-one-admission-gate-holds-lanes-on-load-disk-and-a-machine-cap.md`

## Decision

A pass's copy setup task (`tasks.copy_setup_pass_id`), and the first lane of an open pass with no lane
running, start even when the daemon-wide lane cap is full: one lane over the cap per pass
(`roomForLane`). A copy setup is left out of its project's `maxLanes`, as a pass's own lanes are. The
account's lane limit, the pass's page cap and the overload guard still hold. In the scheduler's line, that
work comes after runs the builder sent with Run Next and before the background queue.

## Why

In the builder's QA an orgtools pass's setup sat queued behind 33 background runs while all six of the
Mac's lanes were busy, and failed when its budget ran out without its session ever starting. The builder
is watching that work live; background runs are not.

Alternatives the builder turned down: only moving watched work to the front of the line (it still waits for
the longest running background run, often 30 minutes or more); pausing a background run for it (its session
stops mid-step and redoes work from its last saved point, a gate in Verifying runs again, and a pause in a git
step goes through crash recovery as a routine path). The cost of the choice: the Mac can run one session per
open pass more than the cap says, which the overload guard still bounds.
