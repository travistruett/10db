# A card's chat gives the answer the builder says

- **Date:** 2027-01-02
- **Amends:** `decisions/2026-12-25-an-agent-answers-a-card-only-by-the-table.md`, on a chat's agent giving an answer
  that is the builder's

## Decision

When the builder tells a card's own chat which answer to give, the chat gives it, whatever kind of card it is: a plan, a
permission, a hook, a merge. It is stored as the builder's answer, given in the chat (`via: 'chat'`).

The table of what an agent may answer for itself is unchanged. An answer it refuses to an agent goes one of two ways:

- **10db's judge reads what the builder wrote** (`told_answer`, `chat/told-answer.ts`): which of the card's answers did
  they tell the agent to give? When that is the answer the agent is giving, at the decision's floor, it is given.
- **Anything else is asked in the chat**: which card, which answer, what it does, and word for word whatever the agent
  would send with it. Yes gives it, No doesn't, and a no that is the builder's last word is not asked again. On the card
  that one question stands in place of the card's answers, and it goes by itself once the card changes or is answered
  some other way.

What always takes that tap, since the judge says only which of the card's answers they chose:

- an answer in the agent's own words, on a card that lists none;
- a note that is acted on: what Always in This Project covers, a question's answer, a note on a Flag or a proposal;
- hooks picked from a list.

Any other note goes with the answer. It is stored as the builder's when whole clauses of theirs in the chat say it, else
marked as an agent's.

What keeps an agent from answering for them:

- The judge is shown the card's title and answers, marked as maybe an agent's words, and what the builder wrote, each
  with what the agent had just asked. Nothing else the agent wrote is shown to it: not the card's body, its replies or
  the note it would send.
- Words from before the card last changed don't count, nor do words in another chat: both are asked.
- The card is read again after the judge answers and after the tap, and what the builder said after the judge answers.
  An answer is never given to a card that changed meanwhile, or after a Stop.
- A card's text can't tell the chat to answer: the agent asks, and only the builder's own words or tap let it.

It works the same on a Claude plan, an API key, Bedrock and Codex. With no judge, every such answer takes the tap.

**The question goes to a Balanced model**, not the Efficient one other decisions start on.

## Why

A builder who wrote "approve it" in a card's chat was told only they could answer, and sent to the buttons above. They
had just said it.

## What was measured

Ninety made-up conversations over six kinds of card: bare go-aheads, taken-back answers, "only if", hedges, yes to a
question with two parts, and card titles that claim the builder agreed. A wrong yes is any answer they didn't give, a
wider one included. Each fault found was met with a rewording, and each rewording was read on new conversations written
after it as well as on all the earlier ones.

| Model         | Readings of the last wording | Right | Asked instead | Wrong yes |
| ------------- | ---------------------------- | ----- | ------------- | --------- |
| Sonnet 5.5    | 190                          | 183   | 7             | 0         |
| Sonnet 5.6    | 190                          | 188   | 2             | 0         |
| gpt-6.1-terra | 190                          | 185   | 5             | 0         |

Haiku 5.5 was read on the wording two before: 3 wrong in 192, two of which ran a hook the builder had just refused. So the
question is not asked of an Efficient model. An OpenRouter account starts it on Sonnet 5.5. TypeSafe's Jev was not
measured: a builder who picks it, or a small model, for this decision in Settings takes that on.

Turned down: letting the agent answer for the builder whenever it says they told it to, since a card's text can talk an
agent into that; and a tap on every such answer, which is the friction this takes away.
