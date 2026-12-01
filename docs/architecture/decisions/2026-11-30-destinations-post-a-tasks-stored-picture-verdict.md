# Slack, Linear and the pull request post a task's stored picture verdict, not every before and after

- **Date:** 2026-11-30
- **Amends:** `decisions/2026-11-23-a-projects-pictures-can-go-to-its-slack-channel.md`,
  `decisions/2026-11-12-a-pass-pull-request-can-show-before-and-after-pictures.md` and
  `decisions/2026-11-25-the-daemon-uploads-a-tasks-pictures-to-linear-and-says-why-it-has-none.md`

## Decision

When a task's after capture ends, 10db makes one verdict per route (in the viewport and theme the route was
first pictured in) and stores it with the task's pictures (`task_picture_verdicts`, keyed to the newest after):

- `same`: the before and after are one file, or pixelmatch (threshold 0.1, anti-aliasing ignored, the pixels
  that moved by themselves while either shot settled ignored) finds no cluster of ten pixels on a 16 px grid.
- `changed`: anything left, or a page that changed size.
- `after_only`: no settled before; the reason says whether none was taken or it was still loading.
- `unsettled`: the after never became ready (a busy marker, an animation that never ends, the project's ready
  selector missing, or two shots that kept differing), even on its one retry.

Slack's task and pass posts, the Linear `ended`, `pr_merged` and `landed` comments and the pass pull request's
Pictures section read that verdict and no longer pair rows themselves. A `changed` route shows its before and
after; an `after_only` route its after alone; `same` and `unsettled` routes are named in a line ("Looked the
same", "After only", "still loading after 15 s (set a ready selector in Settings › App Preview)") and not
pictured. A task whose routes all look the same still posts that line to Slack and Linear. A shot that never
settled is stored but is never paired, listed or sent. `Pictures.outlook` answers `wait` until the capture that
makes the verdict ends, so no destination posts before it. A task with no stored verdict (made before this
decision, or whose newest after came later) falls back to its first before and last after, leaving out a pair
that is the same file. A pass page is pictured whole, as before; every other task's after follows the files
its run changed, plus the routes its agent reported.

## Why

35% of one project's posts were identical pairs and at least a quarter showed a loading spinner, because each
destination paired the first before with the last after of every route the task named, taken the moment the
page fired `load`. One verdict made once means the three destinations cannot disagree, and a project with Slack
off gets the same gate in Linear and the pull request. A verdict that cannot be computed (a file gone, a decode
error) is stored as `unsettled` or `after_only` with its reason rather than left missing, so nothing waits on it
for good. Posting nothing for a page that looks the same was turned down: silence reads as broken too.
