# A failure waits thirty minutes before it is the builder's

- **Date:** 2026-12-19
- **Amended by:** `decisions/2026-12-21-10db-finishes-a-stopped-run-itself.md`, for the card of a run 10db could not finish
- **Amends:** `decisions/2026-11-30-a-status-card-is-never-the-builders.md` (a failed run's card and a ship-failed card are the builder's asks only once they have waited 30 minutes; a skipped-calls listing with nothing to approve, an app proof, a changed `10db.json` and the "10db is setting up" sign-in card are statuses), and the rule-asks card in `apps/daemon/src/inbox/AGENTS.md` (a rule that now asks is a notice, not a card)

## Decision

- **A card can wait.** `detail.waitsUntil` (an ISO time) marks a card that is not yet the builder's. Tier, decider,
  options, answers and every other key stay as they were. No migration. The key is set at the first insert of a
  failed run's card (`failed:<taskId>`) and a ship-failed card (`ship-failed:<batchId>`): now + 30 minutes
  (`FlagInput.waits`, `inbox/card-waits.ts`). It is not set when a card with the same fold key was open, or closed,
  within 24 hours: the failure is back, so it is the builder's at once.
- **Readers test that the key is present, never the time.** `openRowsPage` (list, counts, badge),
  `shouldNotifyOpened` (desktop and phone) and the Report's decisions needed leave a waiting card out. The
  `10db-task` CLI, the builder MCP and the Board still see it and can answer it.
- **A repeat keeps the wait.** `flagCard` carries `waitsUntil` from the stored card into a refresh.
- **The wait ends once.** The status sweep (once a minute) removes the key and emits `inbox.triaged` in one write; the
  removed key is the record that it was announced. A value that does not parse counts as due, so nothing is hidden
  for good. A task that comes to wait on the card (`causeFor`) ends the wait in its own write.
- **An answer from an agent, a stakeholder or a rule while the key is there** posts one Activity notice in the
  answering write (`waiting-answer:<card id>`): the card's title, the answer and who gave it.
- **The Board** gives no Inbox link for a waiting card (`refusalCards` skips it).
- **Not the builder's at all:** a skipped-calls listing with no config to approve and no doubt (`asksForDoubt`) is a
  status, so the Report still reads it and the task drawer keeps Run These Now; the "10db is setting up" sign-in
  card; an app proof, its closed pull request and the changed `10db.json` card (a failed set-up stays an ask); a rule
  that now asks is a notice. Open cards of those kinds close once at start, naming where the matter shows; a
  setting-up card keeps its row and becomes a status in place, so the task it names stays known.
- **Words:** read, host and tool permission cards declare Guardrails; the unproven card is Normal urgency and asks
  "Did this work? <check>"; the prerequisite question is "Build <piece> first?".

## Why

- 12-19 December: 166 cards, 108 answered by an agent, 46 closed themselves, 5 answered by the builder. Of 128 failed
  cards since 28 November, 77 were settled within 30 minutes.
- A failure the builder is watching shows on the Board at once, with Retry; the wait only holds the Inbox, the count
  and the push.
- Nothing is hidden for good: the sweep, an unparseable time and a second failure each bring the card back.
- **Provider parity:** nothing here depends on an account or provider.
