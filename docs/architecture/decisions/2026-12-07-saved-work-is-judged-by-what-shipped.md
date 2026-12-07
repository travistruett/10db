# Saved work that went back is judged by what its batch shipped, not by what the ship set aside

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-12-07-a-set-aside-keeps-its-tasks-saved-work.md` (its "Saved work set aside stays
  saved" paragraph)

## Decision

**The set-aside records nothing.** `setAsideCopyEdits` copies, checks and puts back a copy's uncommitted
files and never writes a task's saved-work record.

**A put-back keeps the record's base and claims.** When all of a task's saved work goes back into a checkout,
only `tasks.kept_work_sha` is cleared (`markTaskKeptWorkPutBack`). `kept_base_sha` and `kept_claims` stay
until the work is forgotten or saved again. A start asks for kept claims only while `kept_work_sha` is set.

**A partial put-back keeps the whole work too.** When only the files a run's claims own go back, the record
names the rest alone, so the whole saved commit is first held at `refs/10db/kept/<task>-went-back`. A later
put-back leaves it there while it has every file still recorded; otherwise it is kept aside and replaced.

**The batch's end judges the work** (`subscribeKeptWorkLanding`, `delivery/kept-work-landing.ts`), for every
task with a run in the batch, a ref at `refs/10db/kept/<task>`, and either nothing recorded as saved or a
went-back ref. Only the files that went back are judged. Those never put back stay saved whatever shipped. A
record the went-back commit does not hold (a park or take-out since) stands as it is.

- A shipped batch is judged by its tip: the landing's candidate commit for a copy that landed in Your folder,
  else its branch's tip. A closed or abandoned batch shipped nothing past where it started (`ci_fix_head`,
  else `base_sha`).
- A file landed when the shipped tip holds its changes, or when a commit of the batch held them and the file
  went on to something else. A file back as it was before that commit did not land.
- When every file landed, the record's remains are cleared and the ref deleted. An abandoned batch deletes
  no ref.
- Otherwise the work is saved again with the claims its record had, the ref narrowed to the files that did not
  land, and the thread names them. The task's next start puts them back.

A pass's batch is not judged: a pass keeps and deletes its pages' work itself, and a pass that ships or closes
deletes the refs of its finished runs.

## Why

The set-aside cannot see what ships, so recording there was wrong both ways:

- A run that committed the saved work and then touched the same file again had landed work recorded as unsaved.
  The next start merged it in a second time, and could refuse the whole put-back.
- A run that deleted or reverted the saved work left nothing dirty, so nothing was recorded, and the landing
  deleted the only copy.

It also wrote the record before the revert, so a revert that failed left the work both recorded and still in
the copy, and it wrote no claims. What the batch shipped answers all of these.

A file the run rewrote on the same lines before its first commit counts as not landed and stays saved. That is
the safe side: an extra saved file is named on the thread, while a deleted ref loses work.

Re-recording is a queued job after the batch ends. A daemon stop in between leaves the ref with no record.

A run with no batch (local delivery) still drops its refs when it is done with nothing still saved: judging it
would need Your folder's state.

Committing saved work onto the branch at put-back stays turned down, for the reason the amended record gives.
