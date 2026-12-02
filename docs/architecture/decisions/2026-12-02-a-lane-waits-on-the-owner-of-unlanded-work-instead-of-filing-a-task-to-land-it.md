# A lane waits on the owner of unlanded work instead of filing a task to land it

- **Date:** 2026-12-02

## Decision

- A lane whose needed work is committed on another task's lane branch (`10db/lane/<id>`) that has not landed
  names that branch, or a commit on it, in `wait_on_prerequisite { branch | commit, why, opId }` (exactly one of
  `taskId`, `branch` and `commit`), on every provider. `mcp/lane-owner.ts` finds the owner: the earliest run of the
  project pinned to the branch (`findRunsByLaneBranch`), or, for a commit, the lane branch of the checkout that
  holds it, never the lane's own task. A commit already on the lane's base, or one no other lane holds, answers
  `waiting: false` with the reason. The call then runs as it did with a task id.
- `propose` of a prerequisite compares open tasks and the lane's goal or issue's landed tasks, as other new tasks
  are, and a match answers the existing task's id with a note to call `wait_on_prerequisite`; it files nothing. A
  prerequisite that names a `10db/lane/<id>` in its title or body resolves to that branch's owner with no judge.
  A prerequisite never joins another lane's waiting proposal, which has no task to wait on.
- A task 10db filed as a prerequisite starts no further link. Its own prerequisite proposal files nothing: it
  joins the one card kept for the task the chain began from (fold key `prerequisite-chain:<root task>`), which the
  builder answers once. The chain is read from the first line of the filed task's description
  (`autoFiledPrerequisiteOf`), with a visited set and a depth limit.
- `wait_on_prerequisite` on a task whose latest run failed, or that was cancelled, still adds the dependency, so
  the waiting task starts no further session and starts again once the builder gets the owner landed. It raises no
  waits-on card: the queued run's Stuck stall attaches to the owner's open failure card ("Holding up: N tasks"),
  so the builder sees that one card. A refusal was tried and dropped: a lane refused hands off naming the gap,
  which starts a fresh session that meets the same refusal until its unasked-handoff limit, then ships without
  the work, and with no dependency a retried owner never resumes it.

## Why

- On 2026-12-02 lanes filed 15 tasks to "land" or "recover" a lane branch that had not landed, around AMP-144. A
  new task's lane has no means to land another lane's branch, so each blocked, filed its own prerequisite or
  failed, and raised a card.
- The lane could not name the owner: the dependency tool needed a full task id, and a prerequisite was compared
  with no open work, so a reworded repeat was filed again.
- The lane branch name is already stored on the run and ends in the last eight characters of the run's id, so the
  owner can be found with no new data.

- A replay of that day's sequence (`mcp/mcp.test.ts`, "replays the AMP-144 prerequisites"): 15 prerequisite
  proposals from three consumer lanes and the lane of the task they file, with the day's wordings, three of them
  naming the owner's lane branch. Before this change the replay files 15 tasks, as the day did; after it, it files
  1 and raises 1 builder card. The other 14: seven attach to an open task (four by the judge's wording match,
  three to the branch's owner with no judge) and seven from the filed task's lane join the one chain card.

## Consequences

- A judge that wrongly matches an open task attaches a prerequisite to the wrong task; the note names the task and
  the lane can propose again naming what differs.
- A lane in a separate copy may not see another lane's branch refs from its checkout; the commit lookup then
  answers that no task owns it, and the branch name still resolves from the database.
