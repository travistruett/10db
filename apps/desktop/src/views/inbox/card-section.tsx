import { visibleBlock } from '@10db/contracts';
import { Code, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { ShowAllFold } from '../../shell/show-all-fold';
import { APPROVED_TEXT } from './code-surface';
import classes from './inbox-card.module.css';

/** One thing a card says apart from the rest: a small label, then its words in the text's own colour. */
export function CardSection({
  label,
  testId,
  children,
}: {
  readonly label: string;
  readonly testId?: string;
  readonly children: ReactNode;
}) {
  return (
    <div data-testid={testId}>
      <Text size="xs" fw={600} c="dimmed" mb={4}>
        {label}
      </Text>
      {children}
    </div>
  );
}

/** Words 10db or an agent will say to someone else, set off with an edge so they never read as the card's own. */
export function Quoted({ children }: { readonly children: ReactNode }) {
  return <div className={classes['quoted']}>{children}</div>;
}

/** About six lines of a command's output before the rest folds behind Show All. */
const PRINTED_FOLD_PX = 120;

/** What a command printed, in a block: untrusted, so only ever text, its hidden characters shown. */
export function Printed({ text, label }: { readonly text: string; readonly label: string }) {
  return (
    <ShowAllFold maxHeight={PRINTED_FOLD_PX}>
      <Code block style={APPROVED_TEXT} aria-label={label}>
        {visibleBlock(text.trim())}
      </Code>
    </ShowAllFold>
  );
}
