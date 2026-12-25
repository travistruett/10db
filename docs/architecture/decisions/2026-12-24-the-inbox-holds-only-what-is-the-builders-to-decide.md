# The Inbox holds only what is the builder's to decide

- **Date:** 2026-12-24
- **Amends:** `decisions/2026-12-01-acceptance-and-try-it-cards-stop.md`,
  `decisions/2026-12-05-10db-measures-the-check-at-landing.md`,
  `decisions/2026-12-01-a-loop-issue-moves-to-done-on-a-verified-merge.md`,
  `decisions/2026-11-30-a-session-asks-to-read-a-folder-through-request-read.md` and
  `decisions/2026-12-03-a-probe-file-notices-when-file-events-stall.md`

## Decision

- **No card says 10db is out of moves.** That 10db stopped trying is its own trouble and no reason to the builder. Such
  a card gives no "Why you" line and no "Yours" name; its title, one sentence and answers say what there is to choose.
- **A check a merged change left unmet stays on its task and is never a card.** The landed sweep still files at most
  two fix tasks and puts what only the builder can try on the QA checklist. After that, or once a fix task is
  cancelled, it asks nothing. The task's drawer lists each such check as "Not met" or "Not confirmed" with what was
  found (`openChecksOf`, `GET /tasks/:taskId/open-checks`) in place of a passed review's tick, until a later fix task
  proves it. Open cards of the old kind close at start.
- **A request to read a file or folder closes when the runs that asked are finished** (done, cancelled, or their task
  closed). It stays for a failed run whose task is open, since a retry can use the answer, and while a task is held
  until it is answered. A later run that needs the folder asks again.
- **A stall of the Mac's file events is told after ten minutes**, counted as probes missed in a row. The stall is still
  noticed after two, and the files changed meanwhile are still looked at once events return.

Every account kind behaves the same: none of this asks a model.

## Why

An audit of the builder's own Inbox: of 61 finished out-of-moves cards the builder answered 8, agents 33, and 20
closed themselves. All 20 file-event cards closed themselves within five minutes. One cleanup the builder approved
cancelled 13 fix tasks that never ran, and their 23 checks came back as a card asking whether to fix them.

The cost: a real gap in merged work gets less attention, since only its task says so, and the drawer used to tick
such a check green. A Linear issue of a loop project whose chain is not verified stays at review with no card whose
Drop moves it; the builder moves it in Linear. Turned down: a notice in Activity for each gap (the same noise in
another place), and closing a Read card at any end of its run (a retry would lose the answer it was waiting for).
