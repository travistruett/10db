# A command outside the sandbox asks only about itself, never where the work happens

- **Date:** 2026-12-29
- **Amends:** `decisions/2026-11-25-a-chat-asks-before-a-command-runs-outside-the-sandbox.md` (the call no longer needs
  the place chosen), `decisions/2026-11-17-a-sessions-first-change-asks-where-the-work-happens.md` (a command is not a
  first change), `decisions/2026-12-04-the-first-change-question-offers-the-last-answer.md` (its exception for a command
  is gone), `decisions/2026-11-26-a-codex-chat-asks-before-a-command-runs-outside-the-sandbox.md` (no longer Here only)

## Decision

- A command a session asks to run outside its sandbox is not a first change. A session that has only read so far, or
  whose question about its files is still open, gets the permission card for that exact command and nothing else.
- The card is asked only while nothing keeps a chat's turn out of the checkout (a task, 10db's git work, a takeover);
  otherwise the call is refused with what holds it. The builder's yes takes the checkout for the rest of the turn, and the
  turn's end gives it back. If something took the checkout while the card waited, the command does not run.
- The session's place stays as it was. Its first edit still asks where the work happens.
- A session that works in the checkout but opened read-only is asked too, once its turn holds the checkout.
- A session on its own branch, or moving to one, is refused as before.
- The question about where the work happens is only ever about files, so it no longer records what made the session ask:
  `ChatWorkStateDto.askedFor` goes, and `PROTOCOL_VERSION` goes from 29 to 30.

## Why

- The builder was asked for a branch when a session wanted to run one command. A branch cannot run a command outside its
  sandbox, so the question had one usable answer, and the permission card followed it anyway: two questions for one yes.
- The checkout is still held, because such a command can write it and a task may be using it. Holding it needs no place:
  Full access already holds it for a session that has chosen none.
- The hold is taken at the yes, not when the card opens, so a card left waiting overnight keeps no task out.
- Such a command can change files from a session that was never asked where. That is accepted: the card shows the exact
  command, the builder says yes to it, and the agent is told to change files with an edit, which does ask.
- Turned down: running it with no hold, since a lane could then write the checkout under it; and recording Your Checkout
  as the place at the yes, since the builder agreed to one command, not to edits in their checkout.
