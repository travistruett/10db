# A review finding is blocking or not, and a later round's blockers name their cause

- **Date:** 2026-12-05
- **Amended by:** `decisions/2026-12-29-one-fix-per-class-and-one-security-pass-per-batch.md`, what puts a later
  round's blocker in scope, and which rejections use a round
- **Amends:** `decisions/2026-10-30-later-review-rounds-check-only-earlier-findings.md` (its round briefs and
  the scope of a later round)
- **Supersedes:** the follow-up filing of `decisions/2026-10-30-later-review-rounds-check-only-earlier-findings.md`,
  `decisions/2026-11-04-a-reused-complete-step-opid-files-no-follow-up-twice.md`,
  `decisions/2026-11-04-a-reviews-complete-step-follow-ups-are-outside-the-step-cap.md`,
  `decisions/2026-11-04-a-step-files-at-most-the-follow-up-cap-by-itself.md`,
  `decisions/2026-11-04-complete-step-follow-ups-are-bounded-per-step.md`,
  `decisions/2026-11-04-only-a-call-that-files-follow-ups-is-bounded-by-the-step-total.md` and
  `decisions/2026-11-29-a-reworded-follow-up-under-a-reused-complete-step-opid-is-not-filed-twice.md`, as they
  apply to `complete_step`. `file_follow_up` and 10db's own follow-ups are unchanged.

## Decision

- A review, plan review or QA step sends its findings in `complete_step.findings` (`StepFinding`, at most
  `MAX_STEP_FINDINGS`). Each is `blocking` or not. The step rejects if and only if at least one finding blocks
  (`findingsRefusal`: a refusal is an `InvalidError` the session corrects and calls again).
- From round 2 a blocker says why it is in scope: `earlier` (the number of the earlier blocking finding it
  re-raises, counted over the newest rejection's blockers), `fromFix` (the fix's own changes caused it), or
  `newRisk` (`security` or `data_loss`, a new problem of that kind). Anything else is non-blocking. The
  `newRisk` exception mirrors `.claude/agents/code-reviewer.md`'s "Blocking" list: those findings block whenever
  they are found.
- Non-blocking findings are stored on the step's result and land with the work. No task is filed for any finding.
  `followUps`, still accepted so a builder-edited persona is not refused, are stored as non-blocking findings.
  Old summaries keep their "Follow-up tasks filed:" lines and old findings read as blocking when the row is a
  rejection (`blockingFindings`).
- A review step records `head`, the run's newest own commit it judged (`newestOwnCommit`, one of `ownWork`'s own
  commits, never a range). The next round's brief lists the run's commits after it and the files each changed
  (at most 200), so it checks what the fix changed and not the base merges.

## Why

Severity was a word parsed out of free text, and round 2's scope was prompt text nothing checked, so a reviewer
could block on anything new. Sorting at the tool boundary makes the scope a refusal, not a request. Filing
non-blocking findings as tasks counted as cost with no reader (F3); recording them keeps them for the night report.
The security and data-loss exception keeps a late find of a real hazard from landing because it arrived in round 2.
