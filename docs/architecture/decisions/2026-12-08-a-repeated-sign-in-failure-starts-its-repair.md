# A repeated sign-in failure starts its repair, and a failing sign-in is rechecked hourly, not every 15 minutes

- **Date:** 2026-12-08
- **Amends:** `decisions/2026-11-25-the-daemon-uploads-a-tasks-pictures-to-linear-and-says-why-it-has-none.md`

## Decision

- A failed picture sign-in check is counted once, at the end of the check, under a fingerprint of the failure.
  When the same failure repeats at least 10 minutes after it began, with the app address and Docker (where the
  project's Docker switch is on) answering, 10db starts the existing Set Up Sign-In task by itself, counted
  against the daily self-start ceiling. A timeout, a down stack, a fingerprint already repaired, a repair in the
  last 24 hours, an open setup task, the repair rule asking, or Not Now for the current command each stop it.
- It posts a notice with Undo (cancels the task) and Ask Me Next Time (the rule asks, so the Set Up card is
  offered instead). The repair ledger sits outside the sign-in record, which a working sign-in deletes.
- A repair that is pending when the daemon stops is started, or its refusal put on the card, at start-up.
- A failing sign-in is rechecked hourly while no setup task is open, and when its command or `10db.json` changes
  or the base branch moves (`SignInSchedule.recheck`: only a project with a standing record, never the no-sign-in
  offer), in place of the 15-minute loop while a card is open.

## Why

On 2026-12-08 one sign-in failure repeated every 15 minutes for days on one card nobody clicked. The loop saw
the failure and did nothing with it. The repair is the task the builder would have clicked, started when the
failure proves itself: twice, apart in time, with the stack up so that a stopped Docker is not taken for a broken
command. Bounds (one per fingerprint, one a day, Not Now, Ask Me Next Time) keep it from looping. The 15-minute
recheck cost a full browser check four times an hour for a fault no one was fixing; an hour still sees a hand
fix. A `10db.json` edit reaches the existing project-changed path (`onProjectChanged`), which rechecks fresh and
clears the record; the hourly `recheck` is for what that path cannot see, such as Docker coming back.
