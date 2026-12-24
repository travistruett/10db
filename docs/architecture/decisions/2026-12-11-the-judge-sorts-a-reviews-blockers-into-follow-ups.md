# The judge sorts a review's blockers into follow-ups

- **Date:** 2026-12-11
- **Amended by:** `decisions/2026-12-24-only-harm-files-a-task-and-an-untouched-one-is-retired.md`, for a blocker that can wait, which files no task
- **Amends:** `decisions/2026-12-05-a-review-finding-is-blocking-or-not-and-later-blockers-name-their-cause.md`
  ("No task is filed for any finding") and `decisions/2026-12-05-a-blocker-at-the-review-limit-stops-the-run.md`
  (which still holds at the limit)

## Decision

- A Review or QA rejection under its round limit is asked of the judge (`finding_sort`) before it is sent back:
  one yes/no question per blocking finding, can it wait for a follow-up task while the change ships? One
  `assess` call per rejection, on the unattended budget, on by default at the 0.8 floor.
- When every blocker reaches the floor, each is filed as an Icebox follow-up task and the work goes on as after
  an approval. The step's result keeps `verdict: reject` and its findings, and gains `followUps`; `sendsBack`
  in `@10db/contracts` is what tells such a rejection from one that sends the work back. An open task that
  already carries a finding is not filed again.
- Otherwise the work is sent back as before, with every blocker. The sort is all or nothing.
- Never asked, so sent back: a Plan Review; a blocker naming a new security or data-loss problem; a warning on a
  watched file; a run with no commits; a loop issue's run; a rejection with no structured findings; the round
  limit.
- Every call is a `judge_calls` row: `follow_up` or `fix_now`, `acted` or `below_floor`, or the fallback that
  sent the work back (off, no key, timeout, error). A call a stop cut short is `stopped`.
- A review that runs again after its blockers were filed (the full check failed, say) is briefed that they no
  longer block.
- Every account kind answers it: API accounts directly, and Claude and ChatGPT plan logins in a session.

## Why

A reviewer decides what is wrong; whether it is worth another round is a second question, and sizing already
answers such questions with a judge. Findings filed under the retry-limit rule went unread because they were
blockers that had survived every round. Here each is judged able to wait before it is filed, anything doubtful
is fixed in the lane, and the limit still stops the run.

Turned down: one call per finding (a "can wait" answer outvoted by another would be logged as acted on);
rewriting the rejection into an approval (it loses what the reviewer said and reads the landing as verified);
sorting at the limit (it undoes the stop). A loop issue is done only once its work reads verified, which a
follow-up nobody starts never would.
