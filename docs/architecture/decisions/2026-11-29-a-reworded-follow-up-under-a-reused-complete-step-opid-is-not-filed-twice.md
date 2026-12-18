# A reworded follow-up under a reused complete_step opId is not filed twice

- **Date:** 2026-11-29
- **Amends:** `decisions/2026-11-04-a-reused-complete-step-opid-files-no-follow-up-twice.md`
- **Superseded by:** `decisions/2026-12-05-a-review-finding-is-blocking-or-not-and-later-blockers-name-their-cause.md`

## Decision

That decision matched a follow-up to one the `opId`'s earlier call filed by equal title. This widens what counts as
the same follow-up; the rest of it stands (the reply names every filing under the `opId`, the bound counts only
what the call newly files, the result's list is the step's current run).

- **What is matched.** A follow-up of the call is an earlier one when its title equals the earlier title, or when its
  words overlap enough: the Dice overlap of the two titles' words is at least 0.6, or the overlap of title plus
  description is at least 0.5. Words are lowercase alphanumerics of two letters or more, minus a short list of
  filler words, each cut of its `-ing`, `-ed`, `-es`, `-s` or `-e` ending. The earlier description is read from the
  filed task (its first paragraph, the line naming the source task, dropped); a task row that is gone compares by
  title alone.
- **Each earlier follow-up matches at most one follow-up of the call.** Equal titles match first, in order; the rest
  match the most alike earlier follow-up still free, so a rerun that adds a new finding still files that one.
- The matcher is `apps/daemon/src/mcp/follow-up-match.ts`, a pure function with no model call.

## Why

A rerun or a later session of the same run writes its follow-ups afresh and has not seen the first session's text,
so the same finding came back reworded and filed a second Icebox task. It happened on a task whose lane handed off
twice: its one follow-up was filed three times. Lanes now hand off earlier in the window, so a task has more
sessions and more chances for it.

A word overlap is cheap, deterministic, and runs inside the write that files the tasks. The cost of a wrong match
is one follow-up not filed, named in the reply as filed, while the reviewer's notes still hold the finding; the cost
of a missed match is a duplicate task the builder removes by hand. The thresholds lean to filing a task when two
texts only share a topic, because a lost finding is the worse of the two.

## Not done

- A follow-up of an earlier round or session under a different `opId` is still not matched, as the amended decision
  said. Showing the rerun session what was already filed before it writes would remove the need to guess, but it
  needs a place in the brief and a read of every earlier filing of the task; it is not built.
- An embedding or model judge of "the same finding" is not used: the filing runs in a database write, and a call out
  of it would hold the write open.
