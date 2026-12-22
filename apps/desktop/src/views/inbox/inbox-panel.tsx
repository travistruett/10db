import { Box, Group, SegmentedControl, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { useUpdates } from '../../daemon/updates-queries';
import { Panel } from '../../shell/panel';
import { useOpenInboxCount } from './inbox-count';
import { InboxFilterMenu } from './inbox-filter-menu';
import { InboxTab, withFilter, type InboxSearch } from './inbox-search';
import { InboxSearchField } from './inbox-search-field';

/** The largest count the switch shows whole. */
const SWITCH_COUNT_CAP = 99;

/**
 * A list's count in the switch: a plain dim number beside its label, lighter than a pill, since the
 * segment's own fill already frames it.
 */
function SwitchCount({ count }: { readonly count: number }) {
  return (
    <Text span fz={11} fw={500} c="dimmed" style={{ fontVariantNumeric: 'tabular-nums' }}>
      {count > SWITCH_COUNT_CAP ? `${String(SWITCH_COUNT_CAP)}+` : count}
    </Text>
  );
}

const TABS: readonly InboxTab[] = Object.values(InboxTab);

function tabOf(value: string): InboxTab | null {
  return TABS.find((tab) => tab === value) ?? null;
}

/** A segment of the switch: its word, and how many wait in it when any do. */
function Segment({ label, count }: { readonly label: string; readonly count: number }) {
  return (
    <Group gap={5} wrap="nowrap" justify="center" align="baseline">
      {label}
      {count > 0 ? <SwitchCount count={count} /> : null}
    </Group>
  );
}

/**
 * The Inbox's panel (spec §1.3 "Head", §4.1 "The panel's head"): the section's name with the filter, then a
 * switch between Decisions, Updates and Resolved, then the search within the one chosen, then its list. Decisions
 * counts what waits on the builder, Updates what is unread. The list is drawn into `onListHost`'s element by
 * whichever tab has rows, so the switch stays mounted as the tab changes. 10db's log of what it did is the
 * Factory's Activity drawer, not an Inbox list.
 */
export function InboxPanel({
  tab,
  search,
  onTab,
  onSearch,
  onListHost,
}: {
  readonly tab: InboxTab;
  readonly search: InboxSearch;
  readonly onTab: (tab: InboxTab) => void;
  /** The search changed: its text (the field writes it after a pause) or a filter. */
  readonly onSearch: (next: InboxSearch) => void;
  readonly onListHost: (host: HTMLElement | null) => void;
}): ReactNode {
  const open = useOpenInboxCount();
  const unread = (useUpdates().data ?? []).filter((update) => update.unread).length;
  return (
    <Panel
      section="inbox"
      title="Inbox"
      controls={<InboxFilterMenu tab={tab} search={search} onChange={onSearch} />}
    >
      <Box
        component="section"
        aria-label="Inbox panel"
        style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}
      >
        <Box pt={4}>
          <SegmentedControl
            size="xs"
            fullWidth
            aria-label="Inbox list"
            value={tab}
            onChange={(value) => {
              const next = tabOf(value);
              if (next !== null) onTab(next);
            }}
            data={[
              {
                value: InboxTab.Decisions,
                label: <Segment label="Decisions" count={open} />,
              },
              { value: InboxTab.Updates, label: <Segment label="Updates" count={unread} /> },
              { value: InboxTab.Resolved, label: 'Resolved' },
            ]}
          />
        </Box>
        <Box pt={8} pb={12}>
          <InboxSearchField
            query={search.q}
            onQuery={(q) => {
              onSearch(withFilter(search, 'q', q ?? null));
            }}
          />
        </Box>
        <div
          ref={onListHost}
          style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
        />
      </Box>
    </Panel>
  );
}
