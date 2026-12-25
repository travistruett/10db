import { InboxKind } from '@10db/contracts';
import { Alert, Box, Stack } from '@mantine/core';
import type { Ref } from 'react';
import { AskAboutCard, type AskHandle } from './card-ask';
import { CardContext } from './card-context';
import { InboxEmpty } from './inbox-empty';
import { InboxCard, type InboxCardProps } from './inbox-card';
import { OpenRowKind, type OpenRow } from './inbox-row-item';
import { InboxTab } from './inbox-search';
import { PassReadyRow } from './pass-ready-row';
import { SystemCardView } from './system-card-list';
import { WaitingContent } from './waiting-content';

/** What the card on screen is told: the draft, and what to do with each change to it. */
export type OpenCardProps = Omit<InboxCardProps, 'item' | 'count' | 'selected' | 'framed'>;

/**
 * The content beside the panel in Decisions: the selected row's card, with a notice above it when the card was
 * answered elsewhere, or the empty state when no row is left and the list is not a sheet over the content.
 */
export function OpenContent({
  row,
  notice,
  empty,
  narrowed,
  onClearFilters,
  card,
  askRef,
}: {
  /** The selected row; null when there is none. */
  readonly row: OpenRow | null;
  readonly notice: string | null;
  /** Whether the content says the list is empty: it has loaded and holds nothing, and no sheet hides this pane. */
  readonly empty: boolean;
  /** Whether a search or a filter narrows the list, so an empty one says "No matches". */
  readonly narrowed: boolean;
  readonly onClearFilters: () => void;
  readonly card: OpenCardProps;
  /** Reaches the box to ask about the card on screen. */
  readonly askRef: Ref<AskHandle>;
}) {
  return (
    // It fills the content's height, so the selected card's action bar sits at the pane's foot.
    <Stack gap="md" style={{ flex: 1 }}>
      {notice === null ? null : (
        <Alert color="yellow" variant="light" role="status">
          {notice}
        </Alert>
      )}
      {empty ? (
        <InboxEmpty tab={InboxTab.Decisions} narrowed={narrowed} onClear={onClearFilters} />
      ) : null}
      {row === null ? null : <Selected key={row.key} row={row} card={card} askRef={askRef} />}
    </Stack>
  );
}

function Selected({
  row,
  card,
  askRef,
}: {
  readonly row: OpenRow;
  readonly card: OpenCardProps;
  readonly askRef: Ref<AskHandle>;
}) {
  if (row.kind === OpenRowKind.System) return <SystemCardView card={row.card} framed={false} />;
  if (row.row.passId !== null) return <PassReadyRow items={row.row.items} />;
  const [first] = row.row.items;
  if (row.kind === OpenRowKind.Sent)
    return (
      <AskAboutCard item={first} askRef={askRef}>
        <WaitingContent item={first} />
      </AskAboutCard>
    );
  return (
    <Box style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
      <AskAboutCard item={first} askRef={askRef}>
        <InboxCard
          {...card}
          item={first}
          count={row.row.items.length}
          selected
          framed={false}
          context={first.kind === InboxKind.Question ? <CardContext item={first} /> : null}
        />
      </AskAboutCard>
    </Box>
  );
}
