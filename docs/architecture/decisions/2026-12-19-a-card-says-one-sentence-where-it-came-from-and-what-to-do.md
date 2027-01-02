# A card says one sentence, where it came from and what to do

- **Date:** 2026-12-19
- **Amended by:** `decisions/2027-01-01-a-card-says-what-went-wrong-before-it-asks.md`, what stands above the answers
- **Amended by:** `decisions/2026-12-21-the-inbox-holds-decisions-and-factory-shows-the-same-ones.md`, the why line, the findings, the note and what is preselected
- **Amends:** `decisions/2026-12-18-a-card-has-a-short-title-and-a-body-ceiling.md`

## Decision

- An open Inbox card answers three questions in order, and nothing else is on screen until asked for: what the
  builder needs to know (the title, then at most one sentence: the brief's `happened`, else the body's first
  sentence, left out when it only repeats the title); where it comes from (one dim source line: the kind's icon,
  "From <task title>" as a link that opens the task as View Task does, the project, the age); what to do (the
  answers, the recommended one preselected).
- Everything else is one closed Details section under the answers, in this order: what 10db already did, why
  the card is the builder's (with the tier's word), what happens if it is left, then the body.
- Above the answers stay what an answer approves or what the card is for: a permission card's command or paths,
  a body that lists what an answer runs (`WHOLE_BODY`), an MCP server's approval, a project's hooks, a
  guardrail diff, principle rows, a lane's question in full (its context after it in Details), the body of any
  card that has answers and no brief, and why it is yours on a permission or hooks card. This
  keeps the 2026-12-18 rule that such a body is never cut, and adds that it is never hidden.
- The kind word and "Yours: <tier>" leave the source line; they are 10db's filing words. A report, plan,
  acceptance, check, watchpoint or feedback card keeps its own component and takes only the source line.
- A row's title wraps to two lines, and its second line is the project and the same one sentence.

## Why

The builder found cards noisy: five cards read in a row each opened with a paragraph, a list of what 10db had
done and two labelled reasons before the answers, and it was not clear what to know, where it came from or what
to do. The brief already holds the one sentence; for a card with none, the body's first sentence is the nearest
thing. Stored words are unchanged, so each card reads as well as its words allow, and rewording the cards is a
separate change.
