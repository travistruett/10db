# An agent answers an Inbox card only by one table of card and choice

- **Date:** 2026-12-25
- **Amends:** `decisions/2026-12-01-the-builder-can-delegate-card-kinds-to-a-coordinating-agent.md`, on the kinds the
  builder can hand over and what stays theirs
- **Amended by:** `decisions/2027-01-02-a-cards-chat-gives-the-answer-the-builder-says.md`, for a chat giving the
  builder's own answer when they tell it to

## Decision

`agentAnswerOf(item, choice)` (`apps/daemon/src/inbox/agent-answers.ts`) says whether an agent may give an answer.
`InboxService.answer` asks it once, before anything acts on the answer, and only for `Answerer.Agent`: the answers a
rule or a stakeholder gives come from the daemon itself.

Four kinds of answer are the builder's: signing in or showing a secret, letting something reach this Mac, loosening
what agents may do (a spending cap and where the project's work is sent among them), and approving work for the
builder. An agent may give every other answer: it can always deny, send back, turn off for now, or say Later.

The table is data, by card kind, Flag detail key and choice. A kind, a Flag detail or an offered choice it doesn't name
is refused to an agent with "Only you can answer this card". A Flag that offers nothing only tells something, so an
agent may dismiss it.

Three more kinds can be handed over, all off until ticked:

- `plan`: Approve on a plan.
- `checks`: Approve on finished work and Sign Off on a Ready page, and Looks Right on a watched change. Merge on a held
  one is never handed over.
- `allow_once`: Allow Once on a call the broker marked plain (`PLAIN_CALL_DETAIL`): a command that runs inside the
  sandbox and hits no hazard, or an edit in the session's own copy, with no judge, limit or endless loop behind it.
  No longer allow is handed over, except on a plain read, as before.

What an answer may be given for the builder comes from the answer, not the card: with `checks` handed over, an agent's
Merge is refused and never stored on the builder's behalf. Settings shows how many answers of each kind agents gave in
the last 30 days, counted by the same function.

## Why

An agent's answer applied to every card but the few that refused it one by one, so an agent could approve a plan, allow
a command, trust a hook or merge a change to its own guardrails. A list of refusals fails open: the next card added is
an agent's to approve until someone remembers it. A table that refuses what it doesn't name fails closed.

The marker is set where the call is judged because a card looks the same from outside: a call outside the sandbox, a
hazard, a network host and a pass's git call, which runs with the builder's credentials, all offer Allow Once and none
said so in its detail. A card with no marker, one raised before it was kept included, stays the builder's.

Turned down: refusing anyone but the builder, which would leave a rule's own answers stuck; and handing over a held
Merge, a hook or a host, whose effect outlasts the task it was asked for.
