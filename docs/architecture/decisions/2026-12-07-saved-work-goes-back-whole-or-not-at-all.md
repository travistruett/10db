# Saved work goes back whole or not at all, and a copy's uncommitted files are set aside at ship

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-11-09-a-turns-work-is-kept-at-a-ref.md` (Workbench spec §5.4's file-by-file put-back)

## Decision

**Put-back.** A task's saved work (`tasks.kept_work`) goes back into a checkout, the builder's folder or a
copy, all of it or none (`putBackKeptWork` in `apps/daemon/src/pass/put-back.ts`, through
`Git.putBackFiles`):

- Every file is planned under the repo lock before any is written. A file still as the work was saved
  over takes the saved version whole; any other is merged three ways; a file that already holds the work
  is counted as back and not written.
- When any file does not merge, is not a regular file, stands beyond a link or changes while it is planned,
  no file is written. The record and `refs/10db/kept/<task>` stay as they were, and the task's thread says
  so once (a repeat at the next start writes no second notice). The run goes on.
- A write that fails puts every file it wrote back as it was.
- With a run's claims (Your folder), the files its claims do not own stay saved. They are narrowed out
  at the ref before any file is written, and the ref is set back if the write is then refused.
- The record is cleared, or narrowed to those files, in one write after the files are on disk. A later
  start never puts the same work back twice.
- `refs/10db/kept/<task>` always names the recorded commit. A lane's park pins it when it records the
  lane's tip (`recordKeptWork`), and a put-back pins it first for a record made before that. Work the ref
  held that the record neither contains nor grows from is kept at `refs/10db/kept/<task>-<sha8>`.

**Ship.** A batch's own copy (PR delivery's worktree, or a separate copy landing in Your folder) that holds
uncommitted files when it ships no longer fails `dirty_checkout`. 10db copies the files under
`~/.10db/kept/ship-<batch>/`, checks each copy by size and SHA-256, puts each back as the branch has it
(`setAsideCopyEdits`, `apps/daemon/src/delivery/copy-edits.ts`), posts one notice naming the folder, and ships
what the runs committed. A folder entry, a bad copy or a file that changed after it was copied still fails
with the dirty-checkout card. Your folder is never set aside at ship, because the files there may be the
builder's.

## Why

**The escaped bug.** A lane's park recorded the lane's tip as the task's saved work but never wrote
`refs/10db/kept/<task>`. The put-back wrote the files that merged, then narrowed the ref for the file that did
not. That compare-and-swap found no ref ("moved from <sha> to nothing meanwhile") and threw, so the record was
never cleared. The run went on in a half-applied folder, and every later start merged the same work in again.
In the Ampsio project this left 11 half-applied files in the builder's folder, including an import of a view
that was not there, which broke the dev stack for a day. In a copy, at four session starts, it re-added a
block the branch already had. The last session did not commit it, and the ship failed `dirty_checkout` with
only a card. Every failing sha in `daemon.log` is a lane-park commit ("10db: unfinished work kept" or a lane
commit), and none was ever at the ref.

**Whole or nothing.** A partial put-back writes a page's import without the file it imports, which is what
broke the folder. The file-by-file rule of spec §5.4 assumed the files were independent. They are not, and
leaving a file as it is while its partners go back is the half-applied state this decision forbids. The cost
is that work which merges in all but one file waits until the conflict is settled. The thread names the file
and the ref, so the session can read the work and apply it by hand.

**Setting aside, not committing, at ship.** What a session left uncommitted in a copy never passed its gate.
Committing it would ship unreviewed and possibly broken changes, as it would have tonight's duplicate block.
Failing leaves the batch stuck on a card. Setting the files aside keeps every byte (the same checked copy
Save and Clear makes) and ships what was verified. The notice names where the files are, so nothing waits on
the builder. A CI fix whose only work was uncommitted ends with nothing pushed, as a fix that wrote nothing
already did.
