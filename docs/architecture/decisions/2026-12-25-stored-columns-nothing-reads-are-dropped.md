# Stored columns nothing reads are dropped

- **Date:** 2026-12-25

## Decision

- Migration 0193 drops 22 columns: `claims.exclusive` and `lease_expires_at`, `conversation_items.handed_back_at`,
  `kinds.fails_at_limit`, `person_contacts.dm_cursor`, `review_generations.kept_sha`, `live_at` and `ended_at`,
  `review_links.owner_account_id`, `mode`, `guest_decides`, `following` and `triage_acting`, `review_notes.state`,
  `routed_to`, `owns`, `triage_step`, `message_id`, `turn_id` and `status_sent_at`,
  `stakeholder_sends.closed_reason` and `workstreams.auto_rerun`. Each was never written, or written and never read.
- A claim has no lease. It is held until a write releases it; the run's own lease owner and fence are unchanged, and
  the scheduler's heartbeat renews only those.
- `ReviewLinkDto.following`, always `false`, is removed with its column.
- A column that reaches an answer an agent reads stays: `stakeholder_sends.auto_answers`, `reply_via` and
  `answered_by` are on `StakeholderSendDto`.
- The migration that builds review triage adds the columns it needs.

## Why

A column nobody reads is code to keep in step: every insert fills it and every reader of the schema asks what it
decides. `claims.lease_expires_at` in particular read as if a claim could lapse, which it never did.

Keeping the triage columns for the work that would use them was turned down: they hold only their defaults, adding
them back is one generated migration, and a review link no longer follows newer work
(`decisions/2026-12-21-a-share-runs-the-projects-own-app-in-a-copy.md`), so what triage needs stored is to be
decided again. The drop can't be undone in place; the copy 10db takes before migrating holds the old values.
