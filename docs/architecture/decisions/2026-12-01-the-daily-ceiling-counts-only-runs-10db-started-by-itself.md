# The daily ceiling counts only runs 10db started by itself, and its card says so plainly

- **Date:** 2026-12-01
- **Amended by:** `decisions/2026-12-21-10db-finishes-a-stopped-run-itself.md`, for a run 10db tries again after its review stopped it
- **Amends:** `decisions/2026-11-28-10dbs-own-work-has-a-daily-ceiling.md`

## Decision

A run is checked by the daily ceiling when `selfStarted` and for no other reason: a fix task, CI fix or skip
follow-up 10db filed and started itself. `selfStarted` is written once, at insert, and never changes. A run the
builder or their agent started is never counted or held, including after 10db restarts it: a stall restart, a
crash retry and startup recovery leave it the builder's. A `selfStarted` run that is restarted stays checked.

This retires the `autoRerun` mark and the earlier decision's bullet that counted the one session 10db re-runs
after a crash, a stall or a recovery. `workstreams.auto_rerun` is no longer read or written; the column stays
until a migration drops it. A session is counted when its run is `selfStarted`.

The card says what was counted, the limit, the waiting runs and what each answer does, in the unit of the measure
that was passed:

- Title: "10db reached its daily limit in <project>" (a project on its fallback account keeps "<Account> has spent
  $N today: carry on or wait for the plan").
- Dollars: "10db has spent $X by itself in <project> today, its limit of $Y." Plan share: "10db has used N% of the
  plan's limit by itself in <project> today, its limit of M%." Sessions: "10db has started N runs by itself in
  <project> today, its limit." The limit is the project's ceiling times one plus the Carry On Todays.
- "Waiting: <run>; <run>."
- Carry On Today starts the waiting runs now and lets 10db do another ceiling (in dollars, share of the plan's
  limit or runs) by itself today. Wait Until Tomorrow leaves them waiting until local midnight, then they start.
  Runs you or your agent start are never held.

## Why

tsk_01a22f4a was started by the builder's coordinating session. The stall sweep restarted it, which marked it
`autoRerun`, and the ceiling held it until midnight, so work the builder started waited on a limit meant for
10db's own spending. The same mark was set by the crash retry and by recovery, so the one defect had three
sources; all three are removed together.

The cost is that a crash or recovery loop of a builder's run no longer counts against the ceiling.
`maxRecoveryAttempts` still bounds those loops, and a run that keeps failing ends in its own card.

The old card named a run as "10db's re-run of your run: Retry starts it now", which needed the builder to know
about the mark. With only runs 10db started waiting, the card says plainly what 10db did, what waits and what each
answer does.
