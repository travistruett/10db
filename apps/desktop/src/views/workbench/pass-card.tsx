import type { PassViewDto } from '@10db/contracts';
import { Box, Group, Text, Tooltip } from '@mantine/core';
import { ExternalLink } from '../board/pull-request-link';
import { PageStatus } from './page-status';
import { PassMenu, type PassActions } from './pass-header';
import { allCommitted, passLine } from './pass-card-line';
import { PrAction, useMergeTo, usePassPr } from './pr-button';
import type { QueueRow } from './queue-rows';
import classes from './pass-card.module.css';

/** Marks the card, which a committed page's foot sends the cursor to. */
const CARD_ATTRIBUTE = 'data-pass-card';

/** Puts the cursor on the pass card's action, where what ships together is decided. */
export function focusPassCard(): void {
  const card = document.querySelector<HTMLElement>(`[${CARD_ATTRIBUTE}]`);
  card?.scrollIntoView({ block: 'nearest' });
  (card?.querySelector<HTMLElement>('button:not([disabled]), a[href]') ?? card)?.focus();
}

/** One page's segment of the progress bar: empty until it is committed, then green; hover names the page. */
function Segment({ row }: { readonly row: QueueRow }) {
  const committed = row.status === PageStatus.SignedOff;
  return (
    <Tooltip
      label={`${row.page.label} · ${committed ? 'committed' : 'not committed'}`}
      withinPortal
    >
      <Box
        component="span"
        className={classes['segment']}
        data-committed={committed ? '' : undefined}
      />
    </Tooltip>
  );
}

/**
 * The top of the rail is the pass: what ships together. One sentence on what to do next, and the pull request's
 * action (default while pages are uncommitted, the primary once all are, View PR once it is open) with the pass's
 * menu. A pass of several pages adds a progress segment for each, in the rail's order, once one is committed. Each
 * page is committed on its own.
 */
export function PassCard({
  view,
  rows,
  now,
  actions,
}: {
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
    <Box className={classes['card']} {...{ [CARD_ATTRIBUTE]: true }} tabIndex={-1}>
      {/* One page, or none committed, has no progress to draw. */}
      {rows.length > 1 && committed.length > 0 ? (
        <Group gap={4} wrap="nowrap" aria-hidden className={classes['segments']}>
          {rows.map((row) => (
            <Segment key={row.page.taskId} row={row} />
          ))}
        </Group>
      ) : null}
      <Text size="sm" className={classes['line']} c={line.failed ? 'red' : 'dimmed'} role="status">
        {line.link === null ? null : (
          <ExternalLink url={line.link.url} label={line.link.label} size="sm" inText />
        )}
        {line.text}
      </Text>
      {pr.opening.error === null ? null : (
        <Text size="xs" c="red" role="alert" mt={4}>
          {pr.opening.error.message}
        </Text>
      )}
      <Group gap="xs" wrap="nowrap" className={classes['actions']}>
        <PrAction
          view={view}
          now={now}
          pr={pr}
          committed={committed.map((row) => row.page.label)}
          allCommitted={allCommitted(rows.length, committed.length)}
        />
        <Box ml="auto">
          <PassMenu view={view} {...actions} />
        </Box>
      </Group>
    </Box>
  );
}
