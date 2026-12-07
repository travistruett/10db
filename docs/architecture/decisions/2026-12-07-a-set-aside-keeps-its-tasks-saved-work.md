# A ship's set-aside keeps its tasks' saved work, puts files back all or none, and writes only through git

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-12-07-saved-work-goes-back-whole-or-not-at-all.md`

## Decision

**Saved work set aside stays saved.** A task's saved work can go back into its batch's own copy at the run's
start and never be committed. When the ship then sets the copy's uncommitted files aside
(`setAsideCopyEdits`), the task records that work as saved again, from `refs/10db/kept/<task>` and its merge
base with the copy's head. The ship's landing then keeps the ref, the thread says so, and the task's next
start puts the work back.

**The set-aside names its folder first and puts back all or none.** The order is:

1. Once every copy under `~/.10db/kept/ship-<batch>/` is checked, the daemon logs the folder and posts the
   notice, before any file is touched.
2. The copy's files go back as the branch has them through `Git.restoreAllFiles`: all of them or none.
3. When any file changed after its copy, nothing is put back, and the dirty-checkout card names the folder
   holding the checked copies.

A deleted file is named as deleted, not copied.

**The daemon writes and removes a checkout's files only through git.** `restoreFiles`, `restoreAllFiles`,
`mergeFileBack` and `putBackFiles` hand every write and removal to `writeThroughGit`. It works as follows:

- It indexes the paths as they are on disk and checks each against the blob its caller read.
- It runs `read-tree -m -u` from that tree to the target tree. Git checks every file before it writes one,
  never writes or removes beyond a link, and never overwrites a changed or untracked file.
- A merged file's bytes become a blob first (`hash-object -w`), and the file keeps the mode it has on disk.
- A write git stops part-way is put back through the same path.

## Why

**The saved work left its task.** Review of the first fix found a case where the set-aside lost track of
saved work:

1. The put-back cleared the record as soon as the files were in the copy.
2. The run ended without committing them.
3. The ship set them aside.
4. The landing found the task done with nothing saved and deleted `refs/10db/kept/<task>`.

The work was then only loose files under a project-level notice. Re-recording it at the set-aside keeps
the ref, and the task, as the owner of that work. Committing the work onto the branch at put-back was turned
down: the runner's commit accounting reads the run's own commits, and a commit made by 10db would change
what counts as the run's work.

**A half-reverted copy hid where its files went.** Before this change:

- The set-aside reverted file by file.
- A file a formatter or dev server rewrote mid-way left the copy half reverted.
- The batch then failed on a card that listed files already gone.
- The verified copies were named nowhere, because the notice and the log ran only on success.

**The daemon followed paths after other processes ran.** `putBackFiles` checked each path when it planned,
then wrote and removed through `writeFileSync` and `rmSync` after git subprocesses had run. An agent working
in the folder could swap a parent directory for a link to a place outside the checkout in that window, and
the daemon would write or delete there. Git's own `read-tree -u` checks the leading path at the moment it
writes. The sandbox's integrity is a hard limit, so no daemon write to a checkout goes around it.
