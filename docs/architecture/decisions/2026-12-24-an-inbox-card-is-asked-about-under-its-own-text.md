# An Inbox card is asked about under its own text

- **Date:** 2026-12-24
- **Amended by:** `decisions/2027-01-01-a-card-says-what-went-wrong-before-it-asks.md`, a reply that comes after the card closed is an update

## Decision

- **Every card in Decisions has one line to ask in, over its answers.** While it is used it grows upward, with two or
  three questions that fit the card and the model it asks. `a` goes to it, and Esc gives the keys back to the card.
- **The answer is part of the card.** What was asked and said ends the card's own text, in the page's own scroll, with
  the answers still in the bar under it. Only the words are drawn: no header, no access control, no list of what the
  agent read. A dim Open in Sessions under the last answer leads to all of that.
- **It is an ordinary chat underneath, on the account of the card's project.** Every card belongs to one project, so
  there is no account to pick and no setting. A card has one ongoing chat, so a second question knows the first. It
  takes no tab in Sessions until Open in Sessions gives it one, whose ⋯ leads back with Open in Inbox.
- **The agent looks the card up; it is not told it.** The chat's system prompt names the card by id and says to read it
  with `get_inbox_card`. An agent wrote most of a card's words, so they never enter the prompt. Any chat may
  call the tool, as it may `get_task`, for a card of its own project only.
- **It explains and recommends; the builder answers.** No tool of the chat answers a card.
- **Not on updates, 10db's own cards or a pass's Ready pages.** An update asks nothing, 10db's own cards belong to no
  project, and a Ready page has its pass to talk to.

## Per provider

The same on a Claude plan, Bedrock, an API key and a ChatGPT plan: the tool and the prompt are the chat's, which every
agent gets. An account with no model for a chat, one that is signed out and one at its limit say so at the box, in the
words Sessions uses, and the question is kept.

## Why

- The builder was taking screenshots of cards into another session to ask what they meant. Asking has to cost less than
  that, or a card is answered without being understood.
- A session's header and controls over an answer make a quick question feel like starting work.
- Radar bills a report on one project to that project's account, and uses its own account only for a report over
  several. A card is always about one project, so the first rule is the whole rule here.
- Turned down: a panel with its own scroll in the bar (a chat window inside a card, with two things to scroll), an
  account of its own for the Inbox (one more setting, and a bill that is not the project's), a direct model call with no
  chat (it could not read the project, and would need its own accounts, limits and follow-ups), and the card's text in
  the first message (out of date by the second question, and text 10db did not write).
