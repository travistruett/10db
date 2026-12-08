# A cancelled run's work is saved with its task, and its copy given up, at the next cleanup

- **Date:** 2026-12-07

## Decision

A batch whose every run was cancelled keeps its work in its copy (`keepCancelledWork`), and a start soon after
joins it there (`delivery/cancelled-kept.ts`). The cleanup sweep
(`decisions/2026-12-07-a-batch-whose-tasks-are-all-closed-is-abandoned.md`) parks such a batch before it does
anything else (`parkCancelledBatches`, `delivery/cancelled-park.ts`): the work becomes its tasks' saved work, and
the batch is abandoned, which removes the copy.

**Which batch.** An open batch in a worktree of its own that carries the `cancelled-kept` notice. It has no
pass, CI fix, pull request or landing copy, and no open card names it. Every run in it is cancelled and holds no
claim, and at least one task is not closed and has one of those runs as its latest. With no such task the batch
is left to the sweep's dropped-batch rule. A batch in Your folder is never parked, because giving it up would
switch the builder's folder. Nor is one whose branch is gone or whose copy is on another branch, which a ship
finds and says.

**What is saved.** The branch's tip with every uncommitted change git does not ignore, except secret files, as
one unsigned commit (`Git.recordPaths`). Making it touches no file, index or branch. Its base is the newest
commit of the batch's base that the branch holds, never one before the batch's `base_sha`, so the files a base
merge brought in are not put back as the run's work. A copy that is already gone left its commits on the
branch, and they are saved alone.

**Where.** Each waiting task's `refs/10db/kept/<task>` is set to the commit. Work the ref or the task's record
held before, which the commit does not descend from, is first kept at `refs/10db/kept/<task>-<8 hex>`, and the
task's thread names that ref. Tasks that shared the copy each record the same commit, and each thread names the
others.

**Order.** The commit is made and the refs are set first. Then, with nothing awaited in between:

1. The batch is read again. If it no longer qualifies with the same tasks (a start joined it, a card was
   raised), each task's ref goes back to what it held and nothing else changes.
2. Each task records the commit as its saved work: `kept_work_sha`, `kept_base_sha` and, in `kept_claims`,
   the claims that own the files it changed, added to any the record already had.
3. The batch is abandoned by the same `abandon` the builder uses, so its branch goes and its tip is kept at
   `refs/10db/abandoned/<batch>`.

The record comes before the abandon. A crash between them leaves an open batch whose work is also saved, never
an abandoned one whose work no start restores. The thread notice is written after the abandon.

**Clearing the copy.** A job queued ahead of the removal puts each saved file back as the branch's tip has it
(`Git.restoreFiles`), only where the file still hashes to what was saved. The removal then finds none of them,
so nothing is copied to the kept folder. A file changed since it was saved, a secret file and a git-ignored
file are leftovers: the removal saves them under the kept folder or keeps the folder with a card, as it does
for any abandoned worktree.

**Nothing to put back.** When the commit is its own base (no commits on the branch, and only secret files
uncommitted), nothing is recorded and no thread notice is written. The batch is still abandoned.

**Starting again.** Before the sweep parks it, a start joins the same copy, as before. After, the start cuts a
new copy and `putBackAtStart` puts the saved work back there before the session begins, all of it or none
(`decisions/2026-12-07-saved-work-goes-back-whole-or-not-at-all.md`). The cancelled run's commits come back as
uncommitted changes.

A start that joins takes the `cancelled-kept` notice off as it is accepted, which keeps the sweep off the batch
while the join is checked. A join that then adds no run (the copy is on another branch, a dependency is not
merged, 10db is stopping) puts the notice back while the batch is still open with only cancelled runs. The next
start then still joins the batch, and the sweep still parks it once the refusal's card is closed. If 10db dies
between the two, the batch has no notice until 10db next starts, when its check of open batches writes it again.

**What the builder is told.** For a batch in its own copy with no pull request, the `cancelled-kept` notice
says beforehand that the next cleanup, which runs every 6 hours, saves the work with the task and removes the
copy, and that the task's next start puts it back in a new copy. Once parked, each task's thread says where the
work is saved and that the copy was given up, and names any secret files that were left out. The help of
Settings › Capacity › Cleanup says that a cancelled run's folder goes and that its work stays saved.

**The batch's end.** A batch that ends has the saved work that went back into it judged
(`decisions/2026-12-07-saved-work-is-judged-by-what-shipped.md`). That leaves a parked record alone. The
record is written before the abandon, so its task is judged only when it also has a went-back ref, and that
decision lets a record the went-back commit does not hold stand.

It starts no session, so it behaves the same on every kind of account.

## Why

A cancelled run's batch stayed open with its folder and branch for good. The dropped-batch rule needs the task
closed or moved on to a newer run, and removals are retried only for finished batches. The builder asked that a
lane's folder go within a day of its run ending in any state, cancelled included, and that a task's kept work
stay reachable and come back when the task starts again.

Saved work already does the second half: a ref keeps the commit reachable and a start puts it back. Parking
reuses it, so a cancelled run's work is held one way and not two.

The sweep parks, not the cancel. Cancelling and starting again in the same copy is the quick path, and it
stays.

What this costs:

- **No minimum age.** A sweep can fall minutes after a cancel. The restart then gets a new copy with the work
  as uncommitted changes, where it would have gone on in the same copy. The notice says so beforehand.
- **A refused abandon leaves the record.** `abandon` refuses a batch while a runner is still winding down, a
  window of seconds. The record then stays while the batch is open. A restart in the same copy posts a put-back
  notice for files that never left it, and the next sweep saves a new commit and keeps the earlier one at a ref
  of its own. No work is lost.
- **Earlier saved work is kept aside by ancestry, not by content.** When it had already gone back into the
  copy, the parked commit holds its files, yet the earlier commit still goes to `refs/10db/kept/<task>-<8 hex>`
  and the thread says the new work does not contain it. Nothing deletes those refs.
- **The work is in git twice,** at `refs/10db/kept/<task>` and `refs/10db/abandoned/<batch>`.
- **A parked task holds saved work like any other.** `remove_task` refuses it, and Remove on the Board discards
  the work with the task. Before it is parked, the same task is removed as one whose every run was cancelled.
- **An older notice does not say the copy will go.** A `cancelled-kept` notice written before this rule keeps
  its wording. The task's thread still says where the work went once it is parked.

Turned down: a grace period before parking, read from the batch row's `updated_at`. Any unrelated write to the
row moves that time, so a batch could go unparked for good with nothing saying so.

Turned down: committing the uncommitted files on the batch's branch. It leaves a commit on a live branch when a
start joins during the commit, signs with the builder's key, and throws when only secret files differ.

Turned down: abandoning first and recording after. A crash between them leaves an abandoned batch whose work no
start restores.

Turned down: leaving the files in the worktree for the removal to save. The same files would be copied to the
kept folder as well, or the folder kept with a card where the leftovers rule asks.

Turned down: parking at the moment of cancelling. It ends the quick path.

Turned down: undoing the record when the abandon is refused, and reusing an earlier record's commit when its
tree is the same. Both cover cases that are rare and harmless, for more code. So does passing the runner's
`isRunning` to the sweep so that the abandon is never refused.
