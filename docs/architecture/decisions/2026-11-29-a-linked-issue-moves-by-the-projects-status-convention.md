# A linked issue moves by the project's status convention on every state change of its task

- **Date:** 2026-11-29
- **Amends:** `decisions/2026-11-26-the-linear-status-move-rides-on-the-reporters-comment.md`

## Decision

A project's Linear settings may hold a status convention (`LinearReporterSettings.convention`): for each
transition of a linked task (`LinearTransition`: started, waiting, review, landed, failed, cancelled), a
`LinearStatusStep` naming a status of the team and a label to add, either of them null. Each owed update maps
to one transition (`transitionOf` in `apps/daemon/src/linear/reporter-status.ts`): `run_started` is started,
`waiting` is waiting, `pr_opened` is review, `pr_merged` and `landed` are landed, and an `ended` to Failed or
Cancelled is failed or cancelled. A verdict, and an `ended` that is done, move nothing.

- Where the convention names the transition, the move is its step: the status found by name in any case (a
  name the team lacks moves nothing), and its label sent as `save_issue`'s `addLabels`. A status the issue is
  already in is not sent again; its label still is, since adding a label the issue has changes nothing.
- Where it doesn't, the defaults hold: started to the first started status, review and landed to the
  review-like status, as before.
- **(a)** A failure or cancel the convention doesn't name goes to the team's first unstarted status, and only
  from a started status 10db itself set. A status the builder chose stays theirs.
- **(b)** Waiting with no step moves nothing.
- **(c)** A transition the convention names is 10db's to move even when the project's note steers status;
  the note still steers every transition the convention leaves out.
- The reporter's guard allows `addLabels` of exactly the one label 10db picked for the run's newest update, a
  steering note included, and refuses `labels` (which replaces the issue's whole set) and `removeLabels`.
- Either way nothing moves from a completed, canceled or unknown type, or over a status the builder set since
  10db's last set.
- An update that is behind the issue moves nothing, neither status nor label: one older than an update the
  same run already took that could move the issue (`Flight.runPickAt`), and one that happened (`createdAt`)
  before the newest recorded update of the task's chain that could (`lastStatusSet`'s `updateAt`,
  `pickStatusMove`'s `happenedAt`). An update could move the issue when it set a status, or when its
  transition can move by the convention (`canMove`), whatever it set or picked. So a retry or an
  out-of-order report never sends the issue back, across runs too: a failed run's end retried after the next
  run started, though that start found the issue in progress already and set nothing, or a start retried
  after the landing. An update that can move nothing (a verdict, a run that ended done, a wait with no step)
  puts nothing behind it, so a start reported after a wait still moves.
- An update that can move nothing (waiting with no step, a step naming neither a status nor a label;
  `canMove`) is taken without the issue's statuses. Every other update with no steering note still needs
  them.
- A Settings save that names no convention keeps the stored one.
- A run that finds its account signed out of Linear makes its updates due at once when another of the
  builder's accounts would take them (`heldAfter` in `reporter.ts`), and the stand-in's session is recorded on
  the stand-in's account (`ExploreOwnerHooks.account`). With no other account they wait the 30-minute hold.

## Why

On Ampsio, 31 of 194 Linear posts moved a status: failures, cancels, merges and waits never moved one, and
the project's convention pairs each status with a single-select label the guard refused. Naming the move per
transition in the project's settings lets 10db follow the team's own workflow with the same guard and the
same pick-in-the-daemon model, on every provider: the move still rides on the session's own Linear
`save_issue`.

- (a) The exact status before the run started is not stored; keeping it needs a column on `linear_posts` and
  a migration, filed as its own task. The first unstarted status, only from a status 10db set, is the safe
  approximation.
- (b) A waiting state has no default a team shares; guessing one would move issues the builder never asked
  to move.
- (c) A convention is the builder's explicit per-transition choice; a free-text note is broader, so the
  specific one wins.
- The review transition keeps today's tested move for an opened pull request rather than dropping it.
- Only the status is recorded on the row (`statusSet`); a label has no column, so the builder-moved check
  reads the status alone.
- Whether an older update is behind reads the newer update's transition, not what it set. A retry's start
  usually sets nothing, since the issue is in progress already, so a rule that counted only the rows with a
  status missed the common order: a start, the failed run's end not yet posted, the retry's start, then the
  end, which sent the issue to the first unstarted status while the task ran. Counting every recorded update
  that can move also covers one that added a label only, with no column and no migration.
- A row held for 30 minutes on an account a run just found signed out went back to that same account when
  the hold ended, since the in-memory note had expired by then: the stand-in only ever took rows that arrived
  inside the window. Due at once, the next pickup still sees the note and picks the other account. An account
  whose check says signed in is picked again whatever its run found, so its rows wait the hold out rather
  than run again and again with no try spent.
- After the note expires the own account is tried once more before the stand-in: one short session per window
  per task, which is how a new sign-in is noticed.
- Turned down: letting the agent pick the label (the guard would have to trust it), and `labels` (it would
  drop the issue's other labels).
