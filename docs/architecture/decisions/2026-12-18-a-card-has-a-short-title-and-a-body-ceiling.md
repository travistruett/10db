# A card has a short title and a body ceiling

- **Date:** 2026-12-18
- **Amended by:** `decisions/2026-12-19-a-card-says-one-sentence-where-it-came-from-and-what-to-do.md`, which folds a card's body under Details except where an answer approves it

## Decision

- A lane question's card title is `<topic>: <first sentence>` cut to 80 characters (`cardTitleFor`); the body
  starts with the whole question. `ask_human` requires `topic`, at most 40 characters. An assumed question's title
  starts "Went ahead: " and names the option taken. The closed card of a question answered from the builder's
  record takes the same title and body.
- A card's macOS notification title names its project; its body is the card's title cut to 120 characters.
- A stored card body is cut to 1,200 characters, ending "… more on the task" (`capCardBody`), where the card is
  raised or reworded (`flagCard`, `raiseQuestion`, `rewordCard`). A "Holding up" list is appended after the cut.
- A lane's question is never cut, though it may run to 2,000 characters (the `ask_human` limit): past the ceiling,
  only the lines after it go. The builder can't answer a question they can't read to the end.
- A body that lists what an answer runs or approves is never cut: a permission card, an MCP server's approval and a
  run's skipped calls (the `WHOLE_BODY` detail). Nobody should approve a command they can't see the end of.
- A card that quotes command output keeps its last 5 non-empty lines and the log's path.
- A card with a brief does not repeat the brief's happened line or its option descriptions in its body.
- A failed card that tasks wait on offers its own Retry once; Retry Dependency is left out when the card has one.

## Why

The week's Inbox review found cards whose title was a whole paragraph, bodies of several screens and install
output pasted whole, so the builder read before they could judge. The numbers are the house style of that
review: a title fits a list row, a notification fits a banner, and a body fits a screen with the full text on
the task or in the log. A repeat-answer match must not merge two questions sharing a first sentence, so the
whole question is also kept in the card's detail (`askedQuestion`), and Knowledge, a resumed lane and the judge
read it from there.
