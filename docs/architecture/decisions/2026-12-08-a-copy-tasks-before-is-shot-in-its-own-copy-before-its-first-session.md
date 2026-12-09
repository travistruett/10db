# A copy task's before is shot in its own copy before its first session

- **Date:** 2026-12-08
- **Amends:** Workbench spec §10 (screenshots for tasks in Your folder),
  `decisions/2026-12-01-frontend-work-gets-an-agent-browser-qa-step.md`,
  `decisions/2026-12-07-a-pull-request-copys-pictures-come-from-its-own-app.md` (their late before)

## Decision

- A task in a local or pull-request copy that the judge marks `pictures` or `pictures_and_gif` (or, with no
  answer yet or the judge off, that `takesPictures` accepts) gets its before shot in its own copy's app, and
  its first session waits for the shot, at most 25 minutes; a stop ends the wait and the before. In a project
  whose copies run no app the before is shot from the shared app, under the launch's 20-second cap.
- A task the judge marks `none` gets no before and no wait, in a copy or in Your folder. The skip is logged
  with the judge's sentence.
- A pass page's before is asked while no task of its pass has taken a turn or had work put back in the pass's
  own runs; the judge's answer is ignored there. A page's first session waits for every before of its pass.
- The late before (asked when a local copy's run was done, from the shared app that still ran the old code) is
  removed. A before that missed its start is not made up later.

## Why

The builder's goal is a before when work starts and an after when it ends, never a picture of the shared app
for a copy task. The late before was a back-to-back pair of the after, taken after the work was written, so
it showed no "before" and, in a copy with its own app, could differ by data the change did not make.
