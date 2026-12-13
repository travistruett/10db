# Only a builder's answer proposes a standing rule

- **Date:** 2026-12-13
- **Amends:** `decisions/2026-11-03-lanes-propose-and-find-principles-and-inbox-answers-become-knowledge.md` (K9)

## Decision

An answered question's "always" and "never" sentences become principle proposals only when the builder gave the
answer. `InboxService.answer` decides that from the answerer its caller passes (`api/answerer.ts` for a call over
the API), never from the note's words or the project. An agent that answers for the builder is still an agent.

The answer itself is unchanged: it is stored with who gave it, recorded as a decision as before, and handed to the
run. `propose` with kind `principle` is unchanged.

## Why

An agent answering one dependency question with "Never infer it from current records." raised "Make this a
principle?" with the question's context gone, and the card said the builder wrote it. A standing rule is the
builder's to state, and one agent's note on one question is not that.
