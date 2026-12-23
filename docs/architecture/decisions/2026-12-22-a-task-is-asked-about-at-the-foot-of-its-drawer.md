# A task is asked about at the foot of its drawer

- **Date:** 2026-12-22
- **Amends:** `decisions/2026-12-22-a-card-says-one-line-and-the-drawer-opens-on-a-brief.md`, whose drawer had two
  tabs and no foot

## Decision

- **Every task's drawer ends in one line to ask in.** It stays one line until the builder uses it. Then it grows
  upward, over the drawer's end, with two or three questions that fit where the task stands and the model it asks.
  Nothing above it moves. It shrinks again when the builder turns to the rest of the drawer.
- **A question starts at once, and is answered in the drawer.** The first one makes the task's chat; the answer is in
  a third tab, Chat, between Brief and Activity. A task has one ongoing chat, so a later question knows the earlier ones;
  one that is archived, or whose work was handed to a task, gives way to a fresh one.
- **It is an ordinary chat.** It runs on the project's account and model, in the sandbox every chat has, and Open in
  Sessions continues it there. It takes no tab in Sessions until then.
- **The agent looks the task up; it is not told it.** The chat's system prompt names the task by id and says to read it
  with `get_task` before answering and again when its state matters. The task's own words, which a lane or an import
  may have written, never enter the prompt.
- **An answer offers, the builder acts.** `offer_task_actions` names up to two of the drawer's own actions, a retry with
  the words for its next session. It changes nothing. The drawer draws a button for each one the task can take at
  that moment, and pressing it is the drawer's own action with its own confirm. The buttons go once
  the builder writes again, or once the task has run since: an offer was made for the task as it stood.

## Per provider

The same on a Claude plan, Bedrock, an API key and a ChatGPT plan: the tools and the prompt are the chat's, which every
agent gets. An account with no model for a chat, one that is signed out and one at its limit say so where the
question was asked, in the words Sessions uses, and the question is kept.

## Why

- Asking about a card meant opening a session and describing the card to it. The builder asked for that to be
  immediate.
- A box that shows its questions and controls at rest is one more block to read in a drawer that was just cut down to a
  brief, so it earns its space only while it is used.
- Turned down: a chat for each question (the second would not know the first), the task's text in the first message (it
  is out of date by the second question, and is text 10db did not write), actions the agent takes by itself from a
  question (asking is not a go-ahead; it still acts when the builder says to), and answering the task's Inbox question
  from the chat (the answer is one press away in Brief, and must be the builder's).
