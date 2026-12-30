# A class of finding is fixed once, and a batch gets one security pass

- **Date:** 2026-12-29
- **Amends:** `decisions/2026-12-05-a-review-finding-is-blocking-or-not-and-later-blockers-name-their-cause.md`
  (what puts a later round's blocker in scope, and which rejections use a round) and
  `decisions/2026-12-06-review-rounds-are-sized-from-10dbs-own-runs.md` (how the night report counts a later
  round's blockers, and which of them count toward one more default round)

## Decision

**One fix per class.**

- A finding carries a `class`, the short name every instance of one defect shares (`StepFinding.class`, null when
  the reviewer gave none). One finding is one instance, so `earlier` still numbers single blockers. The fix's brief
  groups the blockers by class and asks for every instance, the listed ones and any the review missed.
- From round 2 a blocker whose class was already sent back is in scope with no `earlier`, `fromFix` or `newRisk`. A
  rejection made only of such missed instances joins that fix (`joinsFix`): it is sent back but uses no review
  round. A blocker that re-raises an earlier one is a fix that failed, so it counts, and one blocker that counts
  makes the whole rejection a round.
- Joined fixes have a cap of their own, the rigor's review rounds (`WorkstreamStep.joinedFixes`). Past it the run
  stops as `RejectedAtLimit`, and the card names the class.
- The night report counts a missed instance on its own, not as unclassified. The rule that sizes the default review
  rounds leaves out a rejection that joined a fix, and in any other counts a missed instance with the repeats.

**One security pass per batch** (`delivery/security-pass.ts`).

- 10db asks for one security review of the batch's whole change, after its ship check passes and before anything is
  pushed or landed in the builder's folder. It runs when a task that ships has the `security` or `auth` kind, or is
  Careful or Critical.
- It is a plain question through `AgentAdapter.complete` on the project's account, with the model and effort of the
  strongest such task's Review step, else its Implement step. No provider has a branch of its own.
- It is judged against `.claude/claude-security-guidance.md` when the project has one, read at the batch's base. A
  batch can't rewrite what judges it, so a change to that file takes effect once it has landed.
- Its blockers become one fix task in the batch, with a criterion per class. That task's own Review step checks the
  fix; the pass doesn't run again for it. A task that joins later and calls for a review brings a new pass over the
  whole batch.
- What a pass covered is kept by task, not by commit. So 10db's later fix tasks (a failed ship check, the builder's
  note) and the session that resolves a conflicted base merge ship with no second pass. The merge session has no
  Review step either: only the ship check reads what it wrote.
- With no readable answer after two tries the ship stops on its usual card, and Retry asks again.
- The pass reads up to four questions of 400,000 bytes. A longer change still ships, with a warning that names the
  files not read in full.
- If 10db leaves the fix task out of the batch, the ship stops once and Retry reviews the work again. If the builder
  leaves it out, their answer stands.

A Commit Directly task with no batch keeps its own Review step, and a Workbench pass keeps its own review.

## Why

One class of defect used to take many rounds: each review found another spelling of it, each fix closed the one it
was shown, and a security blocker is in scope on every round. Naming the class makes the fix cover all of it. A
missed instance is then the same fix unfinished, not a new problem, so charging it a round would stop runs for being
reviewed carefully. The separate cap keeps a class that never closes from looping.

A security review of each task reads the same shared code again and can't see what two tasks do together. One pass
over the batch sees both, once.

Turned down:

- **Shipping when the pass can't be answered.** Auto-merge could then land work nobody reviewed.
- **A second pass over the fix,** or a record kept by commit, which every fix would make stale. Either would bring
  back the stream of rounds this removes.
- **Asking again by itself when the fix was left out.** A fix that keeps failing would loop through whole runs.
- **Reading the guidance at the batch's head.** The change under review could loosen it.
