# A batch whose tasks are all closed is abandoned, and finished work is swept while 10db runs

- **Date:** 2026-12-07

## Decision

The daemon sweeps finished work after the first pull request watch round, and after that at most every six
hours (`delivery/finished-work-sweep.ts`). It does five things, in this order.

1. **Parks each batch that only keeps its cancelled runs' work.** The work is saved as its open tasks' saved
   work and the batch abandoned, so its copy goes and the task's next start puts the work back
   (`decisions/2026-12-07-a-cancelled-runs-work-is-saved-with-its-task-and-its-copy-given-up.md`).
2. **Abandons each dropped batch.** An open or failed batch with its own worktree is dropped when it belongs to
   no pass, is no CI fix, has no pull request unless that one is closed, has no landing in progress, and every
   run in it is dead. A run is dead when it holds no claim and either it ended (cancelled, failed or done) and
   its task is closed, or it failed or was cancelled and its task has a newer run that got going. A done run of
   an open task is never dead. The batch's open cards go with it, since no answer on them could still do
   anything.
3. **Retries finished batches' worktree removals.** It passes over a landed local copy (recovery runs its
   migrations first), a batch an open card names, one whose kept worktree the builder answered Keep for, one with
   a run still in a lane, and a pass's.
4. **Queues the sweep of ended runs' lane branches** for each active project.
5. **Deletes pushed 10db branches whose work landed or was dropped.** A branch on origin goes once its
   batch has finished and its pull request merged or closed, a pass's only once the pass settled. It stays
   while any batch that has not ended uses it as its branch or as its pull request's base, and it is deleted
   with a lease: only while origin's tip is the head GitHub reports the pull request merged or closed at.
   GitHub stops moving that head once the pull request merges or closes, so a branch someone pushed to after
   that stays, and so does its remote-tracking ref. A branch the builder may still use stays as well: one
   whose batch an open card names, and one whose "Pull request closed without merging" card was answered
   Keep. That card says the work can still land by reopening the pull request on GitHub, which GitHub can do
   only while the branch is there, so the card now says the branch is kept in the repository and on GitHub
   until it is answered, that Delete Branch lets the next cleanup delete it from GitHub, and that Keep leaves
   both.

An open card names a batch when its detail holds the batch's id, or when it is a refused start's card whose
Retry start would join that batch (`delivery/carded-batches.ts`).

What cleanup removes is counted in the app setting `cleanup.report`: each folder's size, measured before it
goes, each branch on origin, when the sweep last looked and how many folders it left held. Settings › Capacity ›
Cleanup shows it. Also counted:

- **Start-up recovery's removals**, the finished batches' worktrees and the worktrees no batch names. Their
  size is not measured, so they add to the count and not to the space, except a copy's worktree, which is
  retired in a job and measured there.
- **The database backups an install pruned.** `install-app.sh` appends each one's size and path to
  `<data dir>/self-update/pruned-backups`; the daemon counts the list at its next start and removes it.

Local branches that cleanup deletes are not counted.

**The first cleanup is the one-time sweep on update.** No extra sweep runs: the first sweep ever to finish
looking is the one that meets what was left over from before 10db swept by itself, and it runs after the first
pull request watch round of the update's first start. The report keeps what it removed apart
(`CleanupReport.firstSweep`): everything counted until that sweep has looked (recovery's removals and the
install's pruned backups at that start) and the removals it queued, whenever they finish. A sweep that stops
before it has looked leaves the next one to be the first. Settings shows it as First Cleanup, beside the
running total.

Abandoning here is the same abandon the builder uses: the branch's tip is kept at
`refs/10db/abandoned/<batch>`, and what only the worktree holds is saved under the kept folder and checked
before the folder goes, or the folder stays with a card. The sweep never loses a task's kept work
(`refs/10db/kept/<task>`): the parking is its one step that saves work there, and an abandoned batch's end
forgets none (`decisions/2026-12-07-saved-work-is-judged-by-what-shipped.md`). A batch without a worktree is
never abandoned by the sweep, because giving it up would switch the builder's folder.

The sweep does not remove a worktree that no batch names. It behaves the same on every kind of account: it
starts no session.

## Why

Closing a task ends its run but not its failed batch, so that batch kept its folder and branch for good. A
removal that failed, or that kept a folder whose card has since closed, was tried again only at start-up, and
the daemon can run for days.

Six hours keeps every removal within the day the builder asked for, without reading each finished batch's
folder every two minutes.

Turned down: taking the lease from the remote-tracking ref `origin/<branch>`. Any fetch, the builder's own or
10db's, moves it to whatever origin holds, so after a teammate's push and a fetch it would name their commit and
the delete would take it from origin and from this Mac.

Turned down: measuring each folder before start-up recovery removes it. Recovery removes them in line, so `du`
on each would hold every start, and recovery looks again at folders it then keeps.

Turned down: a one-time sweep that deletes folders under the worktree root that no batch names and git does
not list. Nothing says whether such a folder holds work, and there is no git to compare it with.

Turned down: running the start-up orphan sweep on the same timer. On a running daemon, a pass's scratch gate or
a teardown's scratch worktree is locked with a batch id that no batch's path matches, so it would look like an
orphan.
