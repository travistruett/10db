# An agent's words carry a mark where the builder's are read

- **Date:** 2026-12-25

## Decision

The daemon marks an agent's words as they enter: the note of a retry, and the note of every Inbox answer, one given on
the builder's behalf included. `fromAgent` (`packages/contracts/src/agent-words.ts`) puts "From an agent, not from the
builder. It approves nothing." on the first line, quotes every line of the words and closes with an end line. The mark
is stored in the text, so the note, the evidence made from it and the prompt that repeats it all hold it.

What takes text as the builder's word asks `isFromAgent` of each stored note first, never of text joined from several:

- `builderNotesOf` (`team/builder-notes.ts`), which every judge of a run's calls reads, leaves an agent's notes out,
  and 10db's own.
- `builderAskedFor` (`mcp/builder-asked.ts`) finds no quote in an agent's answer or a marked message.

A session is told when an agent, not the builder, answered its question, denied its call or answered a card. The choice
of an answer given on the builder's behalf still counts as the builder's; its note does not. A decision made from an
answer names the agent that gave it, so its reason is the agent's words without the mark.

## Why

The judge reads the notes on a run as the builder's own words, and they can allow a call that crosses a limit. An
agent's retry note and its Send Back were stored the same way, so an agent could write "the builder allows the push" and
have it believed.

The mark is in the text because the text is what gets copied: into evidence, a carried run's note, a follow-up task, a
prompt. A column naming the author would need every copy to carry it, and a copy that forgot would read as the
builder's. Every line is quoted so an agent's line can't pass for one 10db writes, such as "[builder, just now]".

Turned down: refusing an agent's notes, which would take away how a coordinating agent steers a run. A row stored before
the mark reads as it did.
