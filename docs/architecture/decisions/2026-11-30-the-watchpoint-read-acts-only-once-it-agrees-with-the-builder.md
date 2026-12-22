# The watchpoint read acts only once it agrees with the builder's own answers

- **Date:** 2026-11-30
- **Superseded by:** `decisions/2026-12-22-what-the-builder-asked-to-be-told-is-an-update-in-the-inbox.md`
- **Amends:** `decisions/2026-11-28-a-watchpoint-hold-is-derived-from-readings-and-answers-not-stored.md` (when a read acts and so holds)
- **Amended by:** `decisions/2026-12-01-a-clean-contracts-change-is-shown-not-asked.md`, for the Contracts starter, now Show

## Decision

After its shadow week the judge's read of a watchpoint hit acts only when at least 80% of the reads scored against
the builder's answers agreed with them. With no scored read it stays in shadow. A clean read the builder sent back
still asks once; the new case asks nothing and raises no card. A doubt the builder answered Looks Right counts as a
disagreement. Clean reads, which always agree, cannot carry the score: the read also stays in shadow until a doubt
has been scored and at least 80% of the scored doubts were sent back.

Only the builder answers the card that lets the read act; an agent's answer to it is refused.

Only answers the builder gave are scored. A Look card an agent answered is left out, and the project decision it
records names the agent, not the builder.

The Contracts starter's guidance reads "Check that nothing is removed or narrowed without its callers updated, and
that nothing outside this repository breaks." Unedited copies move to it by a starter revision; an edited copy is
left as the builder wrote it. A Look card calls an unedited starter "10db's starter check" and says "you asked" only
for a watchpoint the builder wrote or edited.

## Why

In the shadow week the judge read 38 of 41 Contracts hits and 8 of 9 Migrations hits as doubts while every Look
card was answered Looks Right (53 of 86 by an agent). Acting after the week on those reads would have held most
Contracts pull requests on a doubt the builder never shared. The old starter text called every narrowing wrong,
which the builder never said, so the judge held to a rule nobody chose. Counting agent answers would have let an
agent's Looks Right stand in for the builder's.
