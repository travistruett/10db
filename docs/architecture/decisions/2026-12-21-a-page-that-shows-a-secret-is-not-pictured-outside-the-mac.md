# A page that shows a secret is not pictured outside the Mac

- **Date:** 2026-12-21
- **Amends:** `decisions/2026-12-01-a-changed-page-is-posted-as-one-composite-drawn-by-the-pictures-browser.md`, for
  which changed pages are posted

## Decision

- A route whose kept before or after text matches one of the outbound scan's secret patterns sends no still and no
  comparison to Slack, a pull request or Linear. The post says the page shows what looks like a key or password, and
  names the route only.
- The picture stays in 10db, where the builder can look at it.
- The scan's secret patterns include the keys a project's own settings page may show: Stripe, Google, Linear and
  GitLab.

## Why

- A replay's page was scanned at every step, but a still's page was not: only the words of its caption were. A
  changed settings page that showed a key was posted.
- The page's text is already kept with the picture, so the check costs milliseconds and opens no page.

Turned down: blurring the matched text, since a picture is taken before its text is judged and a missed box would
still send the key; and holding a page back for a link or a path in it, since most pages have one.

Known limits: a secret drawn as an image, in a shape no pattern names, or past the 200 KB of text a picture keeps is
not seen, and a picture whose text could not be read is sent unscanned.
