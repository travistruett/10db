import { Box, Paper } from '@mantine/core';
import { createContext, useContext, type ReactNode } from 'react';
import { SELECTED_CARD_ATTRIBUTE } from './use-inbox-keys';

/**
 * Whether a card is drawn as part of the task it is about: the drawer is its frame, so it has none of its own, its
 * title is the drawer's headline, and its buttons start where the text does.
 */
export const CardInTask = createContext(false);

/**
 * What a card draws on: its own bordered paper where a card stands alone, or the plain content area where
 * the Inbox's panel already says which card it is. `selected` marks it as the card the Inbox keys act on.
 */
export function CardSurface({
  framed,
  selected = false,
  children,
}: {
  readonly framed: boolean;
  readonly selected?: boolean;
  readonly children: ReactNode;
}) {
  const inTask = useContext(CardInTask);
  const marker = selected ? { [SELECTED_CARD_ATTRIBUTE]: true } : {};
  if (framed && inTask) return <Box {...marker}>{children}</Box>;
  if (framed)
    return (
      <Paper withBorder p="md" shadow="lift" {...marker}>
        {children}
      </Paper>
    );
  // Unframed, it fills the content's height, so a card's action bar can sit at the pane's foot. The gap keeps a card
  // that fills the pane off its bar.
  return (
    <Box
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--shell-content-padding-block, 20px)',
      }}
      {...marker}
    >
      {children}
    </Box>
  );
}
