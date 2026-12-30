# Metrics is four figures and what stands out

- **Date:** 2026-12-30
- **Amends:** `decisions/2026-11-03-human-touch-is-computed-from-inbox-rows-and-the-event-log.md`, whose panel,
  endpoint and per-day figures are gone

## Decision

Factory's Metrics, for one chosen project, answers how its work has gone in the last 7, 14 or 30 days. It replaces
the Acceptance, Rigor, Human touch and Card types panels.

- **One switch, four figures:** tasks finished, Inbox cards the builder answered of those raised, the share of
  finished tasks a check sent back, and the sessions a typical (median) task took. Each stands beside the same figure
  for the period before, with no good or bad color, and opens the list behind it.
- **Worth a look:** up to three finished tasks that took at least twice the usual sessions (and at least six), and up
  to three types of card with five or more raised of which 80% closed with no answer. With neither, it says nothing
  stands out.
- **What counts.** A task is finished in the period of its last change to done, if it is still done and no Workbench
  pass holds it. A send-back by the builder is not a check's. Cards leave out feedback and those a recorded decision
  answered.
- **One read,** `GET /projects/:projectId/metrics?days=`, computed from existing rows with nothing stored, answers the
  whole page.
- Waiting and failed minutes, cards per kind per day, figures per rigor and the judge-override share are shown
  nowhere. A cancelled card still keeps its targets and `releasedWorkstreams`, as the amended record says.

## Why

The builder found the four panels very busy and could not say what they showed. Each had its own period and its own
table, and none compared with an earlier period, so no number said whether things were better or worse. The panels
also cost 56 queries at their default periods, most of them a query per day or per finished task; the one read is
five at any period.

Keeping the tables behind a Details fold was turned down: it keeps the code and the reads for figures nobody had a
use for. Colors for better and worse were turned down because more finished tasks or fewer cards is not always
better.
