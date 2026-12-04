# A held gate waits while its owner can still settle the files

- **Date:** 2026-12-04
- **Amends:** `decisions/2026-12-02-a-gate-failure-is-charged-to-whoever-caused-it.md` (row 2: who can still
  settle a file) and `decisions/2026-12-01-a-shared-folder-gate-waits-on-another-tasks-uncommitted-files.md`
  (a queued or verifying run is never an owner, and the wait ends when its owner stops writing)

## Decision

An owner (`runner/gate-foreign-owner.ts`) is another task's run whose claims cover a named file and that can
settle it without waiting on the run that asks:

- It writes or waits on a person (starting, running, handing off, waiting on a person, paused on a limit,
  recovering, taken over).
- It is verifying and its gate is not held.
- Its gate is held on files, and a further run, by this same rule and never one already in the chain, can
  settle those. A gate held on a fix task or a crash's timer owns nothing.
- It is queued to go back to its files (next action `uncommitted`, `fix` or `merge`) and its task needs no claim
  that a task in the chain or a gate-held run keeps.

A held gate is known from the runner's memory (`gateHoldOf`), recorded with no await after the check that an
owner is still there. Of two runs whose gates blame each other, the first holds and the second reads its own
gate again, where the first is no owner. After a restart each gate runs again and is read afresh.

The held run fills a lane while its owner may be queued for one, so the scheduler starts a queued run that a
held gate waits on over the lane caps (`gateAwaited`), as it does for a claim a running session waits for.

The ship gate's hold reads the same rule. This is daemon work with no provider session, so a Claude plan, Claude
through Bedrock or an API key, and a ChatGPT/Codex plan behave the same.

## Why

A held run reran its gate as soon as its owner left a writing state, often with the files still uncommitted:
the owner was verifying, or queued to commit them. The rerun failed on the same files, found no owner and used
an attempt. The owner usually settles them shortly after.

The cost is a longer wait: the held run now sits through its owner's gate and send-back, and waits on a queued
owner the builder holds back as it would on one waiting on a person.

Turned down: counting every verifying run as an owner (two held runs are both verifying and would wait for
ever); charging no attempt while naming no owner (nothing would say when to run the gate again, and two runs
that blame each other would rerun for ever); never counting a held run (a run whose owner is itself held on a
third task would be charged, though that third task will settle both).
