# Review rounds keep today's counts, and 10db raises a rigor's default only where its own runs show it helps

- **Date:** 2026-12-06
- **Amended by:** `decisions/2026-12-21-10db-finishes-a-stopped-run-itself.md`, for where the verdicts past the limit come from
- **Amended by:** `decisions/2026-12-29-one-fix-per-class-and-one-security-pass-per-batch.md`, for missed instances of a class being fixed
- **Amends:** `decisions/2026-11-13-each-rigor-sets-its-review-rounds-and-fix.md`: a rigor's default review rounds
  can now be raised from 10db's own runs

## Decision

**Nothing changes today.** The shipped review rounds stay Light 1, Standard 1, Careful 2, Critical 2, and the
reviewer's instructions are unchanged.

**The daemon reports on itself.** The night report has a Review rounds section over the 50 tasks with the newest
review or QA verdict, whatever the report's window. It is in the saved file and in `10db-task report`; no screen in
the app shows it.

- Rows are by reviewing role, rigor (what the task would run at now) and round. A round is one more than the
  rejections that role had already given the task, over all its runs; rounds from the fourth share a row.
- Each row counts verdicts, rejections, blocking and non-blocking findings, the tasks that stopped there and those
  left rejected.
- From round 2, a blocker is a repeat, breakage from the fix, or a new security or data-loss problem, as the
  reviewer marked it. A free-text rejection carries no marks and counts as unclassified.
- Plan Review has rows of its own and sizes nothing. Acceptance send-backs and review runs with no verdict are not
  counted.
- Counts only: no titles and no finding text.

**The sizing rule.** For each rigor, with D its shipped rounds, take the rejections by Review or QA in round D+1
that were followed by another verdict (a second review or the builder's retry gave one). The default becomes D+1,
never above 3, only when all of these hold:

- there are at least 5 such cases;
- more than half of them were approved at the next verdict;
- more than half of those rejections' blockers were repeats or breakage from the fix.

The rule only raises, and is measured at D even after a raise, so a raise does not move its own bar and is
withdrawn once the last 50 tasks stop supporting it.

**How it applies.** The daemon stores the result at 08:00 and when it starts (the app setting
`review_rounds.sized`); reading a report writes nothing. A sized value replaces the shipped default only: a project
or global playbook row wins, and Settings shows the sized value as the default. It is the rounds value everywhere
one is read, so it also bounds a loop's re-plans, a watchpoint warning's send-back and acceptance send-backs. Every
kind of account behaves the same, since all of it reads stored step results.

## Why

Two tasks that used every round started the question. The limit they hit, `maxFixAttempts`, no longer caps review
rounds: each rigor's `reviewRounds` does. A change is worth making only if the numbers show it would help, and the
numbers are in the builder's database, which no lane can read. So the daemon computes them and applies the rule
itself, instead of a change waiting on a report run by hand.

The instructions stay because round 1 is already asked to list every finding
(`decisions/2026-10-30-later-review-rounds-check-only-earlier-findings.md`). A new security or data-loss blocker in
a later round is the nearest sign that round 1 missed something. The report shows it, and nothing rewrites
instructions on its own.

Another round is worth paying for when it finishes the work: mostly approvals, with the blockers it answered being
the ones already known or caused by fixing them. Late blockers that are new problems point at task size, and smaller
tasks come first. Five cases keep one or two odd tasks from moving a default.

The trade-off: a verdict past the limit is uncommon, so a default may stay where it is for a long time.

Turned down: a script run by hand against the database, which leaves the answer waiting on someone to run it;
sizing on every playbook read, which parses many runs' steps each time; and raising the limit now, with nothing
measured.
