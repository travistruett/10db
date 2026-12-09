import type { PassViewDto } from '@10db/contracts';
import { Box, Group, Stack, Text, Tooltip } from '@mantine/core';
import { ExternalLink } from '../board/pull-request-link';
import { PageStatus } from './page-status';
import { PassMenu, type PassActions } from './pass-header';
import { allCommitted, passLine } from './pass-card-line';
import { PrAction, useMergeTo, usePassPr } from './pr-button';
import type { QueueRow } from './queue-rows';
import { TOP_ROW_HEIGHT, TOP_ROW_OFFSET } from './top-row';
import classes from './pass-card.module.css';

/** The frame panel body's top padding. */
const PANEL_BODY_PADDING = 8;

/** Marks the card, which a committed page's foot sends the cursor to. */
const CARD_ATTRIBUTE = 'data-pass-card';

/** Puts the cursor on the pass card's action, where what ships together is decided. */
export function focusPassCard(): void {
  const card = document.querySelector<HTMLElement>(`[${CARD_ATTRIBUTE}]`);
  card?.scrollIntoView({ block: 'nearest' });
  (card?.querySelector<HTMLElement>('button:not([disabled]), a[href]') ?? card)?.focus();
}

/** One page's dot: hollow until it is committed, then filled green; hover names the page. */
function PageDot({ row }: { readonly row: QueueRow }) {
  const committed = row.status === PageStatus.SignedOff;
  return (
    <Tooltip
      label={`${row.page.label} · ${committed ? 'committed' : 'not committed'}`}
      withinPortal
    >
      <Box
        component="span"
        className={classes['dot']}
        data-committed={committed ? '' : undefined}
      />
    </Tooltip>
  );
}

/**
 * The top of the rail is the pass: what ships together. A dot for each page in the rail's order, one
 * sentence on what to do next, and the pull request's action (default while pages are uncommitted, the
 * primary once all are, View PR once it is open) with the pass's menu. Each page is committed on its own.
 */
export function PassCard({
  view,
  rows,
  now,
  actions,
  inPanel,
}: {
  /** The card heads the frame's panel, whose body starts 8 px under the title bar. */
  readonly inPanel: boolean;
  readonly view: PassViewDto;
  readonly rows: readonly QueueRow[];
  readonly now: number;
  readonly actions: PassActions;
}) {
  const pr = usePassPr(view, now);
  const mergeTo = useMergeTo(view);
  const committed = rows.filter((row) => row.status === PageStatus.SignedOff);
  const line = passLine({
    total: rows.length,
    committed: committed.length,
    pr: pr.state,
    checks: view.checks.gate.state,
    mergeTo,
  });
  return (
    <Group
      className={classes['card']}
      {...{ [CARD_ATTRIBUTE]: true }}
      tabIndex={-1}
      mih={TOP_ROW_HEIGHT}
      {...(inPanel ? { mt: TOP_ROW_OFFSET - PANEL_BODY_PADDING } : {})}
      wrap="nowrap"
      gap="xs"
      align="center"
    >
      <Stack gap={6} style={{ flex: 1, minWidth: 0 }}>
        <Group gap={6} wrap="wrap" aria-hidden>
          {rows.map((row) => (
            <PageDot key={row.page.taskId} row={row} />
          ))}
        </Group>
        <Text size="xs" c={line.failed ? 'red' : 'dimmed'} lh={1.35} role="status">
          {line.link === null ? null : (
            <ExternalLink url={line.link.url} label={line.link.label} size="xs" inText />
          )}
          {line.text}
        </Text>
        {pr.opening.error === null ? null : (
          <Text size="xs" c="red" role="alert" lineClamp={3}>
            {pr.opening.error.message}
          </Text>
        )}
      </Stack>
      <PrAction
        view={view}
        now={now}
        pr={pr}
        committed={committed.map((row) => row.page.label)}
        allCommitted={allCommitted(rows.length, committed.length)}
      />
      <PassMenu view={view} {...actions} />
    </Group>
  );
}
