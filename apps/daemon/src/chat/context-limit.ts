import { ChatContextLimit } from '@10db/contracts';

// How much of its context a chat uses before a fresh session follows it. A reading is a share of the window the agent
// compacts at, so raising that window changes what the same percentage means: both the choice and the window decide.

/** Standard's share of the agent's own window. */
const STANDARD_PCT = 70;
/** Longer's share of the raised window: what is left finishes the turn and writes the hand-off note. */
const LONGER_PCT = 75;
/** The window a model with a 1M context compacts at unless it is set, by Claude Code's documentation. */
const DEFAULT_WINDOW = 400_000;

/** The compaction window a chat on Longer asks for; a smaller model's own window caps it. */
export const RAISED_WINDOW = 1_000_000;

/**
 * The share of its context past which a chat continues in a fresh session, or null while none applies. `raisedWindow`
 * is the last reading's window where its session was opened with the raised one, and null where it was not.
 */
export function chatFreshAtPct(chat: {
  readonly limit: ChatContextLimit;
  /** The agent takes a raised window (`capabilities.raisesContextWindow`). */
  readonly raises: boolean;
  readonly raisedWindow: number | null;
}): number | null {
  switch (chat.limit) {
    case ChatContextLimit.Standard:
      // On a raised window, the same number of tokens is a smaller share.
      return chat.raisedWindow === null || chat.raisedWindow <= DEFAULT_WINDOW
        ? STANDARD_PCT
        : (STANDARD_PCT * DEFAULT_WINDOW) / chat.raisedWindow;
    case ChatContextLimit.Longer:
      // The open session still compacts at its own window: the next message opens one with the raised window.
      return chat.raises && chat.raisedWindow === null ? null : LONGER_PCT;
  }
}
