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
- Its gate is held on files, and **every** run that claims one it still waits on is itself an owner by this
  same rule, never one already in the chain. One file that only the chain can settle holds it for as long as
  the chain waits, whoever else can settle the others. A file nobody claims depends on no one. A gate held on a
  fix task or a crash's timer owns nothing.
- It is queued to go back to its files (next action `uncommitted`, `fix`, `merge` or `verify`, the last left by
  a stall restart or a daemon restart of a verifying run) and its task needs no claim that a task in the chain
  or a gate-held run keeps.

A held gate is known from the runner's memory (`gateHoldOf`): the files it still waits on, narrowed at each
poll to those not yet settled, so a file its writer committed and still claims makes no one wait. A gate begins
to hold only while every file it names has an owner, checked and recorded with no await between. Of two runs
whose gates blame each other, the first holds and the second reads its own gate again, where the first is no
owner. Once holding, it goes on while any file it still waits on has an owner. After a restart each gate runs
again and is read afresh.

A file settled and then edited again by a run that holds on this one before the next poll leaves the two
waiting on each other. The next polls end the second hold, unless it also waits on a third run, and then no
longer than that run.

The held run fills a lane while its owner may be queued for one, so the scheduler starts a queued run that a
held gate waits on over the lane caps (`gateAwaited`), as it does for a claim a running session waits for.
The same holds for the queued run of the fix task a held gate waits on.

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
third task would be charged, though that third task will settle both); ending a hold as soon as one of its files
has no owner (the rerun then reads one file with an owner and one without, which `gateBlame` charges to the held
run, for instance when the second writer is turned away and waits for a fix task).
