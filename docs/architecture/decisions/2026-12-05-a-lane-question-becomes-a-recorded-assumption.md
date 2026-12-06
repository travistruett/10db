# A lane question becomes a recorded assumption, and never waits

- **Date:** 2026-12-05
- **Amends:** the trust line §5 rule that a question routed to a named person still waited for them

## Decision

- `ask_human` in a lane (a run that is not a Workbench pass page) never waits, whatever the routing.
  - An assumable question (not `oneWayDoor`, category not `access`) needs `assume`, one of the option labels, and
    `undo`. In one write the card is raised (`InboxService.raiseQuestion`, folding only within the lane), the
    assumption is recorded (`assumptions/record.ts`) and the call's result is stored by `opId`. The call answers
    `assumed: true` with the option and `ASSUMED_NOTE`. The card says what the run assumed and how to undo it,
    recommends the assumed option and offers no "Park the task", since nothing waits on it.
  - An unassumable question raises the same card with no assumed option, keeps "Park the task", and answers
    `assumed: false` with `HOLD_NOTE`: finish what doesn't depend on it, commit, call `report_blocked`.
  - Claude's `AskUserQuestion` in a lane is answered "ask with ask_human, naming assume and undo" and raises
    nothing, so `ask_human` is the one recording path.
- `AWAY_ANSWER`, `answerAway`, `AnsweredAwayError`, `InboxService.answerAwayWaits` and `leftWithBuilder` are gone.
  `SkipKind.Question` stays for rows already stored; no new one is written.

## Why

A Codex lane's product question was routed to a stakeholder over Slack and the run sat in WAITING_HUMAN for 21.5
hours. A lane is always unattended, so a wait on a person only holds its lane, its claims and its batch. Going
ahead on a named option, with the undo written down, costs a card and, when the answer differs, a change task; a
guess at a one-way door is never made, so those hold the run instead.

## Cost

One card per lane question, where a question answered at once left none. A wrong assumption lands before the
answer does; the card names how to undo it.
