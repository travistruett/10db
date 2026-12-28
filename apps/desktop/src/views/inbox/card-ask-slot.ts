import { createContext, type ReactNode } from 'react';

/** Asking about the card on screen: what was said, which ends the card's text, and the box, which stands in its bar. */
export interface CardAskParts {
  readonly thread: ReactNode;
  readonly ask: ReactNode;
}

/** What every card's bar draws of it (`CardActions`); null where there is nothing to ask. */
export const CardAskSlot = createContext<CardAskParts | null>(null);
