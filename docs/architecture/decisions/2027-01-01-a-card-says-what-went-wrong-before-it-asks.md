# A card says what went wrong before it asks

- **Date:** 2027-01-01
- **Amends:** `decisions/2026-12-19-a-card-says-one-sentence-where-it-came-from-and-what-to-do.md`, what stands above
  the answers; `decisions/2026-12-21-the-inbox-holds-decisions-and-factory-shows-the-same-ones.md`, where findings and
  logs are; `decisions/2026-12-24-an-inbox-card-is-asked-about-under-its-own-text.md`, where a late reply goes;
  `decisions/2026-12-29-10db-logs-its-own-friction.md`, what filing can start

## Decision

- **What an answer needs is above the answers, in this order.** The title and its one sentence; for a stopped run, what
  10db made of it; the evidence (a review's findings, or each failed test with its file and what it printed); then the
  card's own text. Anything long folds after a few lines behind Show All, so the answers stay within reach.
- **Details holds the record, under plain labels.** What happened, if you leave it, what 10db did, what the next run
  is told and what 10db recorded. Nothing in it is needed to choose, and nothing in it repeats what is above.
- **Words meant for someone else are set off.** The note to the next run is a quote with an edge; a command's output is
  a code block. Neither is dim text.
- **Explain This asks the question for you.** A card with no recommended answer has one button that asks, in the
  card's own chat, what it is about, what each answer would do and which to pick. It goes once something was asked.
- **A reply that comes after its card closed is an update.** An answer is sent at once, whatever the chat is doing. If
  a question is still being answered, the app says the reply will be in Updates, and it is a row there with what was
  asked, what was answered and a box to reply in. Only a question asked before the card closed makes one.
- **A card that files a task can start it.** File and Start on a friction card and Create and Start on a proposed task
  file it in the Backlog and start it as the Board's Start does, once the answer is stored. A start that is refused
  leaves the task there. A note left on such a card goes onto the task, whichever of the answers files it.

## Per provider

The same on a Claude plan, Bedrock, an API key and a ChatGPT plan: the chat, the start and the cards are 10db's own.

## Why

- The builder read "A task's checks failed. Keep trying?" and its answers, and had to open Details below them to find
  out what it meant. Read over 211 real cards, the findings decided a rejected review and the body decided most others;
  both were in Details.
- Findings went into Details because cards opened with hundreds of words of them. Folding them keeps the card short
  without hiding why it is there.
- A builder asked to start a task, answered seven seconds later, and never saw the reply that said the task named the
  wrong cause. The reply was stored, and nothing showed it.
- Turned down: holding the answer until the reply comes (the builder pressed Send), asking "send anyway?" (a step on
  every answer for a rare case), and a note that is read for words such as "start it" (a button says it plainly).
