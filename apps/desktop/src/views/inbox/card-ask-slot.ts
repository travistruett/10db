import { createContext, type ReactNode } from 'react';

/**
 * Asking about the card on screen: what was said, which ends the card's text, the box, which stands in its bar, and
 * the one-press question above its answers.
 */
export interface CardAskParts {
  readonly thread: ReactNode;
  readonly ask: ReactNode;
  /** A button that has the card explained; null once something was asked, which the thread shows. */
  readonly explain: ReactNode;
}

/** What every card's bar draws of it (`CardActions`); null where there is nothing to ask. */
export const CardAskSlot = createContext<CardAskParts | null>(null);
