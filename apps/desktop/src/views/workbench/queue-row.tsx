import { Badge, Group, Text, UnstyledButton } from '@mantine/core';
import { IconCheck } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { StatusDot } from '../../shell/status-dot';
import { PageStatus } from './page-status';
import { draftKey, useSessionDraft } from '../sessions/session-drafts';
import type { QueueRow as Row } from './queue-rows';
import { CodeSpans } from '../../shell/code-spans';
import classes from './queue-row.module.css';

/** Marks a row's own button, which J and K step through; its menu and link are not. */
export const ROW_ATTRIBUTE = 'data-queue-row';

export interface QueueRowProps {
  readonly row: Row;
  readonly current: boolean;
  readonly onSelect: () => void;
  /** The row's controls (link and menu), drawn beside its button; null when the row has none. */
  readonly menu: ReactNode;
}

/**
 * One page of the queue, drawn as an Inbox row: a status dot (a green check once committed), the page's name, heavier when it waits on the
 * builder, its "n notes" badge while reviewer's notes wait in its draft, and its state line under the name. A hairline parts it from the next; the page shown is on the
 * selected fill; its menu and link to the page in the browser show on hover, on the shown row and with focus; a row that needs nothing is dimmed.
 */
export function QueueRow({ row, current, onSelect, menu }: QueueRowProps) {
  // A reviewer's notes waiting in the page's draft, until they are sent or dropped.
  const [draft] = useSessionDraft(draftKey.task(row.page.taskId));
  const notes = draft.reviewNotes?.length ?? 0;
  return (
    <div className={classes['item']} data-current={current ? '' : undefined}>
      <UnstyledButton
        className={classes['button']}
        aria-current={current ? 'true' : undefined}
        {...{ [ROW_ATTRIBUTE]: true }}
        {...(row.dimmed ? { c: 'dimmed' } : {})}
        onClick={(event) => {
          // A pointer click hands the cursor on to the page's composer, as WebKit does by never
          // focusing the button; Enter on a focused row (detail 0) keeps it here for J and K.
          if (event.detail > 0) event.currentTarget.blur();
          onSelect();
        }}
      >
        <Group gap="sm" wrap="nowrap" align="center">
          {row.status === PageStatus.SignedOff ? (
            // A committed page has nothing left to do: a check, not a dot, so it reads as done at a glance.
            <IconCheck
              aria-hidden
              size={12}
              stroke={3}
              color="var(--mantine-color-green-filled)"
              // 12 px wide with 2 px off each side: the dot's 8 px column, so the names line up.
              style={{ flex: 'none', margin: '0 -2px' }}
            />
          ) : (
            <StatusDot color={row.state.color} />
          )}
          <Text
            component="span"
            size="sm"
            fw={row.state.needsYou ? 500 : 400}
            {...(row.dimmed ? {} : { c: 'var(--mantine-color-bright)' })}
            truncate="end"
            style={{ minWidth: 0 }}
          >
            {row.page.label}
          </Text>
          {notes === 0 ? null : (
            <Badge
              size="xs"
              color="grape"
              variant="light"
              style={{ flex: 'none', textTransform: 'none' }}
            >
              {notes} {notes === 1 ? 'note' : 'notes'}
            </Badge>
          )}
        </Group>
        {/* The state goes under the name, beside the dot's column, so it has the row's width and wraps
            there: "Working · 4 min · median 6" outgrows the queue beside a name. */}
        <Text component="span" size="xs" c="dimmed" display="block" pl={20} mt={4}>
          <CodeSpans text={row.state.line} />
        </Text>
      </UnstyledButton>
      {menu === null ? null : <div className={classes['menu']}>{menu}</div>}
    </div>
  );
}
