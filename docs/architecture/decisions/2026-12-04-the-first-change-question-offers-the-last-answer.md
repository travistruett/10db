# The first-change question offers the builder's last answer in that project

- **Date:** 2026-12-04
- **Amended by:** `decisions/2026-12-29-a-command-outside-the-sandbox-asks-only-about-itself.md`, the exception for a command outside the sandbox
- **Amends:** `2026-11-17-a-sessions-first-change-asks-where-the-work-happens.md`

## Decision

- **Exception: a command outside the sandbox.** When the question was raised by a command outside the sandbox
  (`ChatWorkStateDto.askedFor` is `command`, an app setting per chat), a branch session can't run it, so the bar
  fills Your checkout whatever the last answer was, says a new branch can't run it, and offers no last-answer line
  or Enter. An edit among the asks makes it the question of an edit again.

- The question is still asked in every session. The bar offers the builder's last answer in that project as its
  default: that button is the filled one, and Enter takes it while the bar itself has focus. Enter does nothing
  from one of the bar's buttons, with Shift, on a held key, or before the project has an answer.
- The daemon keeps the answer per project, as the app setting `chat-work-last-choice:<projectId>`, written in the
  same transaction as the place it answered.
- Only an answer the builder gives, on the bar or its Inbox card, is remembered. A Here that 10db records itself
  (Open in Terminal, a git step, Full access, Reopen, a failed move) is not.
- There is no mode toggle and no Shift+Tab. What a session is for follows from what the builder does: it talks,
  its first change asks where, or Plan Tasks and Make a Board Task turn it into Board tasks.

It is the same on every account kind.

## Why

- A quick change on the current branch should be one keypress, and the same builder tends to give the same answer
  in the same project.
- The answer lives in the daemon so that it follows the builder across windows and devices. `localStorage` would
  forget it on another device. An app setting needs no migration.
- A move 10db records on its own is not a preference, so remembering it would offer a default the builder never
  picked.
- Enter only from the bar itself: the key that sends a message must not also answer the question, and a focused
  button's Enter already means that button.
- Turned down: reordering the Inbox card's options to put the default first, because the card's answer is read by
  its position.
