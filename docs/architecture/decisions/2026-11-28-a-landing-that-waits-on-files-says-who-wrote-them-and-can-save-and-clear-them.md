# A landing that waits on files in Your folder says who wrote them and can save and clear them

- **Date:** 2026-11-28

## Decision

The card of a copy landing's `edits_in_the_way` wait no longer calls the files "changes of yours". It
says they are uncommitted changes. For each cancelled or failed run of Your folder (its workstream's
checkout is the project's folder) whose logged edits name a listed file, the card names the run, its
task and that it is now cancelled or failed, with the files it wrote. The edits are read from the
`session.activity` rows of the run's sessions whose tool is one that writes a file (`Edit`, `Write`,
`MultiEdit`, `NotebookEdit`, `apply_patch`), by the path the call aimed at. A file no such row names (a
shell command wrote it, the rows were pruned, or the builder did) is listed as an uncommitted change
whose author 10db can't tell.

The card offers one answer, Save and Clear, on the files it lists and no others. It refuses while a run
works in Your folder. Otherwise it copies the listed files that are still changed to
`~/.10db/kept/landing-<batch id>/<time>/`, reads each copy back by size and SHA-256 (`saveKept`), and only
then puts each listed file back as HEAD has it, a new file being removed (`Git.restoreFiles`, which
hashes each file again just before it writes and leaves one that changed since). A copy that is not good
removes nothing. The notice that reports the answer names every listed file the answer did not clear.
Those that still block are under "left": a folder entry, a file git ignores (never touched) and a file
that changed since it was copied. Those that already hold what HEAD holds are listed apart: clean, or
changed only in the index, which 10db never writes (the notice says to unstage with
`git restore --staged`). The notice says the landing goes on by itself only when neither list has a file;
otherwise it says it goes on once nothing is left. The landing rechecks every minute.

## Why

On 2026-11-28 two cancelled shared-folder runs in Ampsio left 15 modified and 2 new files in the folder,
and a landing waiting on them told the builder they were theirs. `task_start_dirt` records what was
dirty before a task started, not what a run wrote, so the attribution comes from the run's own logged
edits.

The builder had no way past the card but committing, stashing or discarding files by hand. Saving first
makes clearing safe even when a listed file is the builder's own.

## Trade-offs

- A file a run's shell command wrote is not attributed. Recording the files an edit tool wrote beside the
  activity row would not reach runs already logged.
- The answer is refused while any run works in Your folder, even one unrelated to the files, because a
  running run's half-done edits are not worth guessing about.
- A change that is staged but matches HEAD in the worktree is not cleared (the folder's own index is
  never written), and neither is an ignored file in the way, so the landing may wait again on them; the
  notice names them rather than saying the landing goes on.
