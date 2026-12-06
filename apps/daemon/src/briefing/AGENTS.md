# Briefing

- A later review round's brief (`roundSection` in `prompts.ts`) numbers the newest rejection's blocking findings
  (`blockingFindings`; an older row shows its notes), the numbers a blocker's `earlier` names. It also lists the
  fix's own commits and files (`fix`), which come from `ownWork`'s own commits after the rejection's `head`
  (`delivery/run-commits.ts`, where `newestOwnCommit` and `filesOfCommits` also live; each file list is a commit's own diff), never from `HEAD` or a range: a lane commit moves neither, and a shared batch branch
  carries siblings' commits and base merges. A builder-edited persona is never overwritten, which is why the brief
  carries the findings rules too
  (`docs/architecture/decisions/2026-12-05-a-review-finding-is-blocking-or-not-and-later-blockers-name-their-cause.md`).
