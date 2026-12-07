# A batch whose tasks are all closed is abandoned, and finished work is swept while 10db runs

- **Date:** 2026-12-07

## Decision

The daemon sweeps finished work after the first pull request watch round, and after that at most every six
hours (`delivery/finished-work-sweep.ts`). It does three things.

1. **Abandons each dropped batch.** An open or failed batch with its own worktree is dropped when it belongs to
   no pass, is no CI fix, has no pull request unless that one is closed, has no landing in progress, and every
   run in it is dead. A run is dead when it holds no claim and either it ended (cancelled, failed or done) and
   its task is closed, or it failed or was cancelled and its task has a newer run that got going. A done run of
   an open task is never dead. The batch's open cards go with it, since no answer on them could still do
   anything.
2. **Retries finished batches' worktree removals.** It passes over a landed local copy (recovery runs its
   migrations first), a batch an open card names, one whose kept worktree the builder answered Keep for, one with
   a run still in a lane, and a pass's.
3. **Queues the sweep of ended runs' lane branches** for each active project.
4. **Deletes pushed 10db branches whose work landed or was dropped.** A branch on origin goes once its
   batch has finished and its pull request merged or closed, a pass's only once the pass settled. It stays
   while any batch that has not ended uses it as its branch or as its pull request's base, and it is deleted
   with a lease: only while origin's tip is the head GitHub reports the pull request merged or closed at.
   GitHub stops moving that head once the pull request merges or closes, so a branch someone pushed to after
   that stays, and so does its remote-tracking ref.

What the sweep removes is counted in the app setting `cleanup.report`: each folder's size, measured before it
goes, each branch, when it last looked and how many folders it left held. Settings › Capacity › Cleanup shows
it. Start-up recovery's removals are not counted.

Abandoning here is the same abandon the builder uses: the branch's tip is kept at
`refs/10db/abandoned/<batch>`, and what only the worktree holds is saved under the kept folder and checked
before the folder goes, or the folder stays with a card. A task's kept work (`refs/10db/kept/<task>`) is not
touched. A batch without a worktree is never abandoned by the sweep, because giving it up would switch the
builder's folder.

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

Turned down: running the start-up orphan sweep on the same timer. On a running daemon, a pass's scratch gate or
a teardown's scratch worktree is locked with a batch id that no batch's path matches, so it would look like an
orphan.
