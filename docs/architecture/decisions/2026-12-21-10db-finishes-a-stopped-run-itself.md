# 10db finishes a stopped run itself

- **Date:** 2026-12-21
- **Amended by:** `decisions/2026-12-22-10db-finishes-a-run-its-checks-files-or-hand-offs-stopped.md`, which kinds of failure
  are 10db's to finish
- **Amends:** `decisions/2026-12-01-the-daily-ceiling-counts-only-runs-10db-started-by-itself.md`,
  `decisions/2026-12-05-a-batch-ships-without-the-runs-its-review-stopped.md`,
  `decisions/2026-12-05-a-blocker-at-the-review-limit-stops-the-run.md`,
  `decisions/2026-12-06-review-rounds-are-sized-from-10dbs-own-runs.md` and
  `decisions/2026-12-19-a-failure-waits-thirty-minutes-before-it-is-the-builders.md`

## Decision

A run that ends `rejected_at_limit` or `nothing_built` is 10db's to finish. No card is raised when it stops; an Activity
notice says 10db is working out why.

- **Diagnose.** One question with no tool, on the project's own account at the Capable tier, reads the task, every
  verdict, what the sessions said and the diff. Its answer is one of: fix, rebuild, ask the builder, or already done
  elsewhere. An answer that can't be read counts as a plain fix (or a rebuild when nothing was built). While the account
  can't take a question the run waits, for at most 30 minutes, and then goes on without one.
- **Try, at most twice.** The step the rejection goes back to runs again with the diagnosis as 10db's note, one model up
  unless the model is pinned or already the strongest. A rebuild plans first. "Ask" is a try too: the session has the code,
  so it looks for the answer before it calls `ask_human`. The try is counted in the write that starts it.
- **The daily ceiling holds the tries**, whoever started the run, and a held try waits for tomorrow.
- **A try that changed no code is not reviewed.** The last rejection stands. A run that has never committed gets one
  review a try, since its answer may be that nothing needs building.
- **Park.** After two tries, or when the work is on another branch already, the card "10db couldn't finish a task" says
  what stopped it. It carries `waitsUntil: 'unasked'`, a wait no time ends, so it is not in Open until another task
  waits on it. A question only the builder can answer is an ordinary ask, "10db needs an answer to finish a task", whose Retry
  needs the answer as its note; so is a try that something kept from starting for 30 minutes. 10db never closes the task.
- **The batch** ships without the run once it is parked, and refuses every Ship while 10db is still deciding. The second
  review of unchanged work is gone, and with it the rule that held Ship anyway back until it had run.
- **Anyone else's retry takes the run over.** Its tries start again if it stops again. A run whose task was closed, or
  whose batch is over, is let go; one whose task was set aside is parked.
- **Left alone:** an onboarding repair, a Workbench page, and every other kind of failure.
- **The transition says "10db tried again"**, never "retried by the builder".
- **Review-round sizing keeps its rule.** The verdicts past the limit now come mostly from 10db's tries, on a stronger
  model than the round they stand for, so they flatter one more round. The rule still adds at most one.
- **The night report counts it:** stopped, finished without help and by which try, couldn't finish, taken over, and what
  the tries used, over two weeks. Under half finished without help, over two weeks or 20 stops, turns it off.

Every kind of account behaves the same. The ceiling is dollars, a share of the plan or a count of sessions, so an account
that reports no cost is bounded by sessions.

## Why

- From 6 to 21 December 44 tasks stopped this way. 33 got a real retry and 32 of those finished, 22 on the first one.
  Someone asked for each retry by hand. Seven of the stops were read in full, and none needed anything only the builder knew.
- After a rejection the next review approved 194 of 244 times when the code had changed, and 2 of 34 when it had not. The
  second review of unchanged work approved 0 of 25.
- In a replay of 37 past stops every diagnosis could be read, and about 17 of the 22 that had a hand-written retry note
  said the same thing. The replay does not show that the tries would have passed.
- Turned down: a session with tools for the diagnosis, which costs more and needs a checkout; more than two
  tries, which would let one task spend without end; closing work that looks done
  elsewhere, which a wrong answer would lose; and reviewing the same code again.
