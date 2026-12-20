# A status card is never the builder's

- **Date:** 2026-11-30
- **Amended by:** `decisions/2026-12-19-a-failure-waits-thirty-minutes-before-it-is-the-builders.md`, a failed run's card waits 30 minutes before it reaches Open, and more raisers are statuses
- **Amends:** `decisions/2026-11-17-every-card-has-a-tier.md` (a `status` card is now decided by a rule, and never by the builder)

## Decision

- **A status card never names the builder as its decider.** `flagCard` throws `StatusCardError` for `CardTier.Status`
  with `decidedByBuilder(...)`, and `tests/repo/src/card-deciders.test.ts` fails on a card builder that declares both.
  A status declares `decidedByRule()`, so Open (`openRowsPage`) leaves it out and `shouldNotifyOpened` never pushes it.
  A card the builder must act on is an `ask`.
- **A new status posts one notice.** `flagCard` posts a `notice.posted` event, key `status:<fold key>`, with the card's
  title and body when it inserts a status, so it shows in the project's Activity. A repeat that folds posts nothing.
- **A status that may need the builder carries an escalation** (`FlagInput.escalation`, `inbox/status-escalation.ts`):
  how long it may stand (30 minutes), which of the seven things the builder then owns, and the answers it offers. The
  status sweep (`createStatusSweep`, once a minute on the injected clock) turns a status past its deadline into the
  builder's ask in place: the same row, with the builder as decider, its answers, and an `inbox.triaged` event so the
  desktop and the phone tell the builder as they do for a card that just opened. A repeat of the status after that
  rewrites its words and leaves the ask alone.
- **Raisers that are statuses now:** the failing pull request checks 10db is fixing, a pull request's catch-up
  conflict (30 minutes, then Check again), the base branch being red, gh being unreachable (30 minutes, then Check
  again), a project's held gate (15 minutes, then Keep Waiting, before the hold's own half-hour limit ends and the gate's
  failure stands), a run waiting on a prerequisite, a queued or batch stall (30 minutes, then its Stuck answers), a
  copy landing waiting for its base to be still, a failed self-update (30 minutes, then Try Again), Linear updates that
  are not going through (30 minutes, then Retry and Dismiss; updates held for a sign-in stay the builder's), and a
  refused start that time or 10db can clear (a busy folder, a failed fetch, unfinished dependencies: 30 minutes,
  then Retry and Cancel). A refusal only the builder's Start can help (a dirty checkout, gh signed out, a missing branch,
  a start cut short by a restart) stays an ask at once, since they pressed Start. A run that stalled again, CI that stopped, a ship gate out of
  moves and the findings-repeat card keep their asks; the findings-repeat card is Out of Moves, not Product and Taste.
- **A repeat never hands a builder's card back to a rule.** A status that folds into an open builder card keeps its
  decider and answers; one that turns a status into a builder's card emits the triage event that notifies.
- **The guard checks one half of what was planned.** The repo test fails on a status that names the builder; the other
  half, a builder card with no options, was dropped: many real asks (a closed pull request, a rerun that failed) offer
  only Dismiss, so it would flag dozens of correct cards.
- **The label is true.** "Yours: <tier>" appears only on a builder card, and no card 10db closes by itself is
  labelled Out of Moves.
- **The 2026-11-28 prerequisite decision** (`decisions/2026-11-28-a-run-blocked-on-a-prerequisite-waits-as-a-queued-run-behind-a-dependency.md`)
  is unchanged except where its status card shows: in Activity, not in Open.

## Why

- In the last 7 days 276 of 521 cards (53%) were closed by 10db with no answer, 95 of them within 30 minutes, because
  about 120 raisers declared the builder as decider for a card that only said what 10db was doing. They sat in Open
  labelled the builder's, buzzed the phone and closed themselves.
- A status that is wrong for half an hour is the builder's; one that clears is not. The escalation keeps both true
  without a second card: the row the builder sees is the row that was in Activity.
- **Provider parity:** nothing here depends on an account or provider; the cards, notices and sweep are the same on a
  Claude plan, Bedrock or an API key, and Codex.
