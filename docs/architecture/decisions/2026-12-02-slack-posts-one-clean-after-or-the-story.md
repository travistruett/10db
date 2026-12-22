# Slack posts a task's recorded story, else one clean after, and never a page that is showing its own error

- **Date:** 2026-12-02
- **Amends:** `decisions/2026-11-30-destinations-post-a-tasks-stored-picture-verdict.md`
- **Amended by:** `decisions/2026-12-12-slack-shows-a-changed-pages-before-and-after-beside-its-story.md`, for posting a changed page's before and after
- **Amended by:** `decisions/2026-12-12-a-story-proves-the-screen-that-changed.md`, for a route with no before
- **Amended by:** `decisions/2026-12-21-a-replay-shows-the-control-before-it-is-pressed-and-outlives-a-failed-retry.md`, for how often a page that is not ready is said

## Decision

For a finished task outside a pass, Slack posts, per route of the task's verdict:

- the route's recorded story as its GIF, as before; else
- one readiness-checked after (no before, no pixel-diff outlines, no composite) with a line "No story was
  recorded for `route`"; the after is posted for `changed`, `after_only` and `same` routes alike.

The pull request, Linear and pass posts keep the composite; this decision is Slack's alone.

A page is not ready, whatever else it shows, when it has a visible `role="alert"` with text (`app error`), a
`fetch` or XHR that failed during the load and was not answered by a later success of the same method and path
(`failed call`), a visible leaf that says only "loading" or "please wait" (`loading text`), a busy marker or
an animation that never ends. The project's ready selector still replaces every one of these checks. An after
that is not ready is never posted: the post says the app was not ready and no picture was taken, once per task,
and 10db takes the after again after 1, 5 and 15 minutes (the cap), each capture bringing the app up and
checking it again.

A before judges a change only when it was readiness-checked (it carries the page time of its shot) and, for a
task outside a pass, was taken after the task's first run began. Any other before leaves its route `after_only`
("its before was never checked for readiness", "its before was taken before the task's run").

A task whose after kept nothing says the capture's own reason (the page did not settle, the app did not answer,
the browser could not be signed in) rather than the project's last sign-in failure, which applies only when the
capture recorded no reason.

## Why

The 2026-12-02 review of Ampsio's landing post found a composite of two pages that had not loaded: a
2026-11-30 before that was a loading spinner (marked settled by a column default, never readiness-checked)
and an after that was the app's own "Accounts did not load" box, passed as clean. The outlines were pixel
clusters between two unloaded pages. Sixteen captures that failed on page-load timeouts were also posted as
"the dev login command failed". The builder ruled that a task with no story shows one clean after and says so.

Alert false positives (a success toast that is a visible `role="alert"`) read as "not ready" and are retried
three times; a project that deliberately fails a call, or shows such a toast on load, names a ready selector.
Not retried, and left for follow-ups: skip posts, a page-load timeout, an after with an error overlay, and
the capture's reason across a restart (it is held in memory).
