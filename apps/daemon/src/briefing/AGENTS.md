# Briefing

- A later review round's brief (`roundSection` in `prompts.ts`) numbers the newest rejection's blocking findings
  (`blockingFindings`; an older row shows its notes), the numbers a blocker's `earlier` names. It also lists the
  fix's own commits and files (`fix`), which come from `ownWork`'s own commits after the rejection's `head`
  (`delivery/run-commits.ts`, where `newestOwnCommit` and `filesOfCommits` also live; each file list is a commit's own diff), never from `HEAD` or a range: a lane commit moves neither, and a shared batch branch
  carries siblings' commits and base merges. A builder-edited persona is never overwritten, which is why the brief
  carries the findings rules too
  (`docs/architecture/decisions/2026-12-05-a-review-finding-is-blocking-or-not-and-later-blockers-name-their-cause.md`).
- The pack's `prerequisites` are the task's direct dependencies, so a lane sees them before it files another.
  `prompts.ts` carries them in the session brief and the after-compaction one, for every provider, and
  `get_context` returns the data. It is a bounded read of its own project's records: ID, clipped and quoted title,
  task status, whether its latest run is in this run's batch, and a count of the rest; never a description, thread
  or path. Null, and no section, for a task with none. Neither a status nor a batch proves the work is in the
  lane's copy, and the brief never says it is: it tells the lane to look there, wait on a listed task by its ID,
  and propose only a gap none covers. It changes nothing about filing, waits or scheduling.
