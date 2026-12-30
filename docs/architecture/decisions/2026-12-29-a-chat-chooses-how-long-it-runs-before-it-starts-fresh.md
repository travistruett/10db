# A chat chooses how long it runs before it starts fresh

- **Date:** 2026-12-29
- **Amends:** `decisions/2026-11-13-one-explore-engine-runs-sessions-and-plan.md` (the fixed 70% limit, for a chat)

## Decision

- **Each chat is on Standard or Longer**, chosen on the context ring's card, above Start Fresh Now. Standard is the
  default. The choice is the chat's own and is stored with it. Every other conversation the engine runs keeps its
  fixed limit, and lanes keep their own hand-off settings.
- **Longer raises the window Claude Code compacts at** (`autoCompactWindow`, 1,000,000 tokens), so 10db's limit is
  meant to come before Claude Code's own compaction. Standard sets no window, so the builder's own setting stands.
- **The limit is a share of the window the session reports** (`chat/context-limit.ts`):

  | Choice   | The open session                                            | Starts fresh past               |
  | -------- | ----------------------------------------------------------- | ------------------------------- |
  | Standard | on the agent's own window                                   | 70%                             |
  | Standard | on a raised window over 400,000 tokens                      | 70% of 400,000, so 28% of 1M    |
  | Longer   | on a raised window, or an agent whose window 10db can't set | 75%, about 750,000 of 1M tokens |
  | Longer   | Claude, not yet reopened with the raised window             | no limit from 10db              |

- **The next message after picking Longer reopens the session with the raised window**, resuming the same agent
  session, once nothing it started still runs. Until then the card says when Longer starts.
- **Picking Standard never closes a session.** A chat already past Standard's limit writes its hand-off note as soon
  as it is idle, after the current turn and never during it. Its agent session keeps the raised window for as long as
  it is resumed; the fresh session after it opens without one.
- **Provider parity.** A Claude plan, Bedrock and an API key take the same setting, sandboxed or with Full access, and
  a smaller model's window caps it. Codex's own compaction limit is not raised: Longer is 75% of the window Codex
  reports, and the card says Codex may compact first.

## Why

One limit does not suit every chat: some are worth keeping whole for longer, at the price of a fuller context.

Claude Code's documentation, as read from search summaries, says a model with a 1M window compacts by itself near
367,000 tokens, in a default window of about 400,000. A larger share alone would then never reach 750,000. The pinned
SDK's types call the window in a context reading the resolved autocompact window, so raising it also changes what a
percentage means. That is why Standard has a second row. None of this was measured in a live session: not the default,
not that the setting moves the window, not that a smaller model caps it, and not that a resumed session takes it. If
the setting doesn't act, a chat on Longer shows Claude Code compacting before 75%.

A session on Longer can hold more than the agent's own window. Resumed without the raised one, it would be compacted
before it could write its note, so the raised window follows the agent session and not the choice.

Turned down:

- **A limit in tokens.** It means nothing on a smaller window, such as Codex's.
- **95% of a 1M window.** It leaves too little room to finish a turn and write the note.
- **Setting a window for Standard too.** It would override the builder's own.
- **Changing the window of the open session through the SDK.** Whether it applies to a running session is not known.
