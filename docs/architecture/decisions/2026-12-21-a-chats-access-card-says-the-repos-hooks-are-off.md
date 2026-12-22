# A chat's access card says the repo's hooks are off, not a line above the composer

- **Date:** 2026-12-21
- **Amends:** `decisions/2026-12-18-a-chat-names-the-repos-unapproved-hooks-in-one-line.md`, where the chat says it

## Decision

A chat no longer shows a line above its composer when the project's hook card is open. The card behind the title
row's shield, which says what a sandboxed chat may do, says "This repo's hooks are off until you review them." with
Review Hooks, which opens the card in the Inbox. It shows in every sandboxed chat of the project while the card is
open, and not in a chat with Full access. A Radar topic's conversation has no shield and says nothing.

The hook card is still answered in the Inbox only, which counts it among its open cards.

## Why

The space above the composer is for what the chat needs now: the working line, a permission, a question. The line
spent two rows there on something it had to explain was not about the message, on every reload. It also listed an
event once per hook, so a repo with two `PreToolUse` hooks read as a mistake, and it showed in a chat with Full
access, which does load the repo's hooks.

Whether the repo's hooks run is part of what the sandbox allows, and the shield's card already says that Full access
loads them. A builder who wonders why a hook did not run finds the reason there, and one who has not wondered is told
by the Inbox. Saying nothing in the chat was turned down: a missing hook would then have no explanation where it is
noticed.
