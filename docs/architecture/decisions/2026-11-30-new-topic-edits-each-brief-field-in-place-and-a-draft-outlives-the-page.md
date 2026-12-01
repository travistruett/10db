# New Topic edits each brief field in place, and a draft outlives its page

- **Date:** 2026-11-30
- **Superseded by:** `decisions/2026-12-01-a-radar-topic-is-a-form-and-its-conversation-is-optional.md`

## Decision

- A topic's brief edits one field at a time, in place: Enter or leaving the field saves that field as one patch, Esc
  puts the old value back, and an editor with several controls (rhythm, sources, account, Tell me) has a Done
  button. The topic page's Edit Topic opens the same editors rather than a form with Save Changes and Cancel.
- Leaving New Topic never asks and never discards: the draft stays, listed in Radar's panel and Topics table as a
  draft, and Discard Draft is the only way to remove it. `/radar/topics/new` makes the draft once and replaces
  itself with the draft's own address.
- The draft's conversation is drawn by Radar's own view from the open chats, with the setup message hidden and the
  brief beside it in the splitter Plan uses.

## Why

One save per field means the conversation's next turn reads what the builder just set, which the backend's
`get_topic_draft` relies on, and a half-finished form never has to be reconciled with an agent that writes the same
fields. A leave guard would have said "discard your changes?" about edits that are already saved. Reusing Plan's
whole session tab was turned down because it carries a title row, git steps and a Plan panel that New Topic has no
use for.
