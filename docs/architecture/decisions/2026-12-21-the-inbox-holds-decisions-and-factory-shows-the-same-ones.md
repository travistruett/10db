# The Inbox holds decisions only, and Factory shows the same ones

- **Date:** 2026-12-21
- **Amended by:** `decisions/2027-01-01-a-card-says-what-went-wrong-before-it-asks.md`, findings and logs are above the answers
- **Amended by:** `decisions/2026-12-22-what-the-builder-asked-to-be-told-is-an-update-in-the-inbox.md`, the Inbox has Updates beside the decisions
- **Amends:** `decisions/2026-11-25-factory-leads-with-needs-you-then-projects.md`,
  `decisions/2026-12-19-a-card-says-one-sentence-where-it-came-from-and-what-to-do.md`

## Decision

- **One count.** Factory's Needs you is the Inbox: the same rows, in the same order, six of them, then "N more in
  the Inbox". The first figure at a glance and a project's yellow badge count the Inbox's rows, as the sidebar badge
  does. A question its run went ahead on is in none of them, nor among the decisions the Report counts.
- **A stopped run is not something that needs the builder.** 10db finishes it
  (`decisions/2026-12-21-10db-finishes-a-stopped-run-itself.md`), so it raises nothing in Needs you and no badge.
  - While 10db is on it, it counts as running.
  - Once 10db has given up, it is a gray line under its project, in a fold that says how many couldn't finish, for
    as long as its task is open. The line says why and carries Retry and Close Task.
  - A failure of a kind 10db does not take on keeps a red dot and its own unfolded line for a week, and its project
    opens by itself, since no one is on it.
- **A card says why it is the builder's**, in one short line under its sentence, from what of theirs it touches.
- **Nothing that can't be undone is preselected.** A recommended answer is preselected only when it can be undone;
  on a one-way door, only when the answer itself says so. Enter alone never allows a permission.
- **Findings, paths and logs are in Details**, whose label counts the findings. They open under the answers by
  themselves when the answer picked ships the work as it is or needs a note, since those are the answers that
  can't be given without them.
- **The note is a button** until it is wanted. What 10db would tell the next try is in Details, is sent with the
  answer it belongs to, and the builder's note is added to it rather than replacing it.
- The High badge on a row goes: the order already says it.

## Why

The builder saw two lists that disagreed: Factory said no run waited and eight had failed, in red, beside an Inbox
of twelve. Most of both were stops 10db could act on, so the red said "look here" about work with nothing for the
builder to do, and a project with steady stops always looked broken.

Cards opened with the reviewer's findings, a prefilled note and a red badge above a question that needed none of
them to be answered. A card's findings run to hundreds of words; the question is ten.

Turned down:

- Dropping stopped work from Factory. The builder would then learn of an unfinished task only by missing it.
- Keeping Retry All for failures with one cause. 10db retries by itself, and a cause it can't clear is a card.
- Grouping stopped lines by cause. After 10db's own tries what is left rarely shares one.
