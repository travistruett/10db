import { Box } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import { CONTENT_WIDTH_PX, ContentWidth } from '../shell/content-width';
import classes from './conversation-layout.module.css';
import { ListScrolledContext } from './list-scrolled';

/** The widest a conversation's column is drawn, so a line of the reply stays readable. */
export const CONVERSATION_WIDTH = CONTENT_WIDTH_PX[ContentWidth.Reading];

export interface ConversationLayoutProps {
  /** The region's name. */
  readonly label: string;
  /** The screen's bar across the whole space: a session's bar, a Plan's title, a page's name. */
  readonly header?: ReactNode;
  /** The list, which fills the height left over, and whatever sits right above it (the judge line). */
  readonly children: ReactNode;
  /** Under the list, in the column: the working line, what waits on the builder, and the composer. */
  readonly footer: ReactNode;
  /** Under the composer: what a new conversation offers (Plan's recent conversations). */
  readonly after?: ReactNode;
  /** A parent that is not a flex column gives its height this way. */
  readonly h?: string;
  /** The bar's hairline: only while the list is scrolled under it, or always, as the Workbench's page bar. */
  readonly edge?: 'scrolled' | 'always';
}

/**
 * Every conversation's frame (Sessions, Plan, the Workbench): the screen's bar on top, then one centred
 * column at most `CONVERSATION_WIDTH` wide, whose list takes the height left over and scrolls inside
 * itself, with what the footer holds pinned at its foot. The bar takes a hairline while the list is
 * scrolled under it.
 */
export function ConversationLayout({
  label,
  header,
  children,
  footer,
  after,
  h,
  edge = 'scrolled',
}: ConversationLayoutProps) {
  const [scrolled, setScrolled] = useState(false);
  return (
    <Box
      component="section"
      aria-label={label}
      h={h}
      style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}
    >
      {header === undefined ? null : (
        <Box
          className={classes['header']}
          data-scrolled={scrolled || edge === 'always' || undefined}
        >
          {header}
        </Box>
      )}
      <Box
        maw={CONVERSATION_WIDTH}
        w="100%"
        mx="auto"
        style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
      >
        {/* Each part is the column's own item, as the list sizes itself by `flex: 1` and the rest keep
            their height: another box between them would make the list's height a nested flex's. */}
        <ListScrolledContext value={setScrolled}>{children}</ListScrolledContext>
        {footer}
        {after}
      </Box>
    </Box>
  );
}
