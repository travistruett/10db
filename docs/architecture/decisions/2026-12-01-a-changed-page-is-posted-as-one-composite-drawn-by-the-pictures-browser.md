# A changed page is posted as one composite drawn by the pictures browser, from a full-page shot and the page's text

- **Date:** 2026-12-01
- **Amends:** `decisions/2026-11-10-task-pictures-come-from-a-pinned-chromium-and-stay-on-the-mac.md` and
  `decisions/2026-11-30-destinations-post-a-tasks-stored-picture-verdict.md`
- **Amended by:** `decisions/2026-12-21-a-page-that-shows-a-secret-is-not-pictured-outside-the-mac.md`, a page that
  shows a secret

## Decision

- Beside each settled viewport shot of a before or an after, the pictures browser keeps the whole page as a PNG
  (only when it is at most 8,000 px high, so an endless list keeps its viewport shot alone) and the page's aria
  snapshot (at most 200 KB of text). They are columns of `task_screens` (`full_sha256`, `aria_text`); the file
  lies under `screens/` by hash, and `removeUnnamed` and the prune sweep count it as named by that row.
- For a route the verdict calls `changed`, 10db compares the two whole pages (the shorter padded to the taller,
  the padding counting as changed), chooses what to show (`pictures/change-crop.ts`: the clusters' box with 48 px
  round it and at least 480 by 270; the viewport's worth from just above the first cluster when clusters cover
  most of the page; the whole page with each cluster outlined when they are far apart) and draws one image with
  `PageCamera.drawHtml`: JavaScript off, no reach, the two PNGs as `data:` URLs, before over after (side by side
  when the part shown is tall), a label strip on each, the change outlined and a caption above, scaled to fit
  one 3840 by 2400 draw. It is stored in `task_picture_composites`, in the same write as the verdict.
- The caption is the first one or two changed lines of a line diff of the two aria snapshots, worded by a pure
  function and passed through the outbound scan whole, before any cut. A text change with no pixel cluster is
  `changed` in the verdict.
- The same change in several viewports or themes of a route is drawn once ("same in dark and at 768"). Slack
  (a title and alt text per file), the Linear `ended` comment and the pass pull request post the composite for a
  changed route; `same`, `after_only` and `unsettled` routes keep their lines and images. At most four images a
  post, three in Slack, which shows a fourth only as a "+N" over the third; the rest are counted.

## Why

Two full viewport pictures hide a small change and double the images in a post. The page's own text says what
changed without a model call, so every provider gets the same caption. The picture and the text are never sent
to a model; they go only where the verdict's pictures already went.
