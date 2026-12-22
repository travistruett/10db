# A chat names the repo's unapproved hooks in one line, and the hook card is answered in the Inbox only

- **Date:** 2026-12-18
- **Amended by:** `decisions/2026-12-21-a-chats-access-card-says-the-repos-hooks-are-off.md`, where the chat says it

## Decision

A project's hook card ("Run the repo's hook in this project's sessions?") is answered in the Inbox and nowhere
else. A chat (a Sessions chat, a Radar report's or finding's discussion, a Radar topic conversation) no longer
docks it with its choices. When its project has the card open, the chat shows one dim line instead: the session
is running without the repo's hooks, that this is a standing question about the project and not about the
message just sent, and a Review button that opens the card in the Inbox.

- The line shows once per project: the first chat to show a card keeps it, and a later chat in that project shows
  nothing for the same card. A card the daemon raises again for a changed hook has a new id, so its line shows
  once more. The record is in memory for the window, so a reload shows the line again.
- Answering the card in the Inbox closes it, and the line goes with it. The composer stays usable throughout.
- The permission and question cards a chat's own session waits on still dock in full above the composer. The
  Inbox's hook card, what each of its answers does, and Settings › Trust are unchanged, as are Codex sessions,
  which read no Claude hooks.

## Why

The card was given to every chat of a project, not only to a session that waits on it. A session never waits:
it starts without the hooks and runs. A Radar discussion runs in a project (the first by name when the report
spans projects), so a builder who asked a question about a TypeScript release was handed a days-old card about
an unrelated repository's hooks, with four choices, directly above the box he had just typed in. It read as a
question about his message and as the answer holding the chat up. A permission or question card is the chat's
own and blocks a turn; the hook card is a standing question about the project and belongs where such questions
are listed. One line keeps the reason a hook is missing visible in the chat where the builder may notice it
without making it look urgent. Showing the line in every chat of the project would bring back the same noise
one line at a time, so it shows once.
