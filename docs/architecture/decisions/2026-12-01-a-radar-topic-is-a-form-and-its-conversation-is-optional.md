# A Radar topic is a form, and its conversation is optional

- **Date:** 2026-12-01
- **Supersedes:** `decisions/2026-11-30-new-topic-edits-each-brief-field-in-place-and-a-draft-outlives-the-page.md`

## Decision

- A topic's brief is a form of always-live inputs, never click-to-edit. A draft saves each field as it is
  committed (blur, Enter, a select's change) through `PATCH /radar/topics/:id`; a saved topic's Settings tab is the
  same form and waits for Save Changes, holding the leave guard while it is dirty.
- A field the builder has edited keeps their unsaved value when the server sends a new one; every other field takes
  the server's value (the assistant writing it) and is outlined for about two seconds.
- A draft starts no conversation. `POST /radar/topics/:id/conversation` creates the Plan chat when the builder first
  opens Ask Claude, once (a second call returns the linked chat; a topic that is not a draft is a 409). The assistant
  suggests in its reply and writes a field only after the builder agrees in the chat.
- A starter and Track This make the draft already filled (a starter's brief, or the run's input as the objective).
- Leaving New Topic still never discards a draft; Discard Draft is the only way to remove one.

## Why

QA of the chat-beside-a-brief layout found it heavy for a builder who knows what they want, and a starter's brief
already needs no interview. A form shows the whole topic at once and is the same screen to edit later. Starting the
chat on demand removes a Plan chat and a model turn from every draft that never asks for one. Apply buttons on
suggestions would need a new tool, so agreement in the chat stands in for them until that proves clumsy.
