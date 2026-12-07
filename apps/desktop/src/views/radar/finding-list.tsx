import { Badge, Chip, Group } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { RaisedPanel } from '../../shell/raised-panel';
import { outcomeWords } from './finding-outcome';
import classes from './finding-list.module.css';
import { ItemTag, TAG_ORDER, tagOf, type ReportItem } from './report-items';
import { SET_ASIDE_LABELS, SIZE_LABELS, isFolded } from './run-words';

const TAG_LABELS: Readonly<Record<ItemTag, string>> = {
  [ItemTag.Act]: 'Act',
  [ItemTag.Try]: 'Try',
  [ItemTag.Watch]: 'Watch',
  [ItemTag.SetAside]: 'Filtered',
};

const TAG_COLORS: Readonly<Record<ItemTag, string>> = {
  // Act is the app's blue, the colour of the counts that point at it; orange stays for warnings. Try is the
  // same blue one step quieter, drawn as an outline.
  [ItemTag.Act]: 'blue',
  [ItemTag.Try]: 'blue',
  [ItemTag.Watch]: 'teal',
  [ItemTag.SetAside]: 'gray',
};

/** An item's tag as a small coloured badge: the list's rows and the drawer's head both wear it. */
export function TagBadge({
  tag,
  fill = false,
}: {
  readonly tag: ItemTag;
  /** Fills its column, text centred, so the list's tags line up as one column. */
  readonly fill?: boolean;
}) {
  return (
    <Badge
      size="sm"
      fullWidth={fill}
      variant={tag === ItemTag.Try ? 'outline' : 'light'}
      color={TAG_COLORS[tag]}
      tt="none"
    >
      {TAG_LABELS[tag]}
    </Badge>
  );
}

/** The list's filter: All, or one tag. */
export type ItemFilter = ItemTag | 'all';

/** One chip per tag the report has, after All, each with its count; picking one narrows the list. */
export function ItemFilters({
  items,
  value,
  onChange,
}: {
  readonly items: readonly ReportItem[];
  readonly value: ItemFilter;
  readonly onChange: (filter: ItemFilter) => void;
}) {
  const counts = TAG_ORDER.map((tag) => ({
    tag,
    n: items.filter((item) => tagOf(item) === tag).length,
  })).filter((c) => c.n > 0);
  return (
    <Chip.Group
      multiple={false}
      value={value}
      onChange={(next) => {
        onChange(TAG_ORDER.find((tag) => tag === next) ?? 'all');
      }}
    >
      <Group gap={6} aria-label="Show" role="group">
        <Chip value="all" size="xs" variant="light">
          {`All ${String(items.length)}`}
        </Chip>
        {counts.map(({ tag, n }) => (
          <Chip key={tag} value={tag} size="xs" variant="light">
            {`${TAG_LABELS[tag]} ${String(n)}`}
          </Chip>
        ))}
      </Group>
    </Chip.Group>
  );
}

/** What a row says at its right: a finding's size, or what became of it; a filtered item's reason. */
function endOf(item: ReportItem): string {
  if (item.kind === 'aside') return SET_ASIDE_LABELS[item.entry.reason];
  return isFolded(item.finding.state)
    ? outcomeWords(item.finding.state)
    : SIZE_LABELS[item.finding.size];
}

/**
 * A report's items as one raised list of rows: each says its tag, its title on up to two lines and its size,
 * outcome or reason, and opens in the drawer. A decided finding and a filtered item read dimmer.
 */
export function FindingList({
  items,
  openId,
  onOpen,
}: {
  readonly items: readonly ReportItem[];
  /** The item the drawer shows, marked in the list. */
  readonly openId: string | null;
  readonly onOpen: (id: string) => void;
}) {
  return (
    <RaisedPanel>
      {items.map((item) => {
        const quiet = item.kind === 'aside' || isFolded(item.finding.state);
        return (
          <button
            key={item.id}
            type="button"
            id={item.id}
            className={classes['row']}
            {...(item.id === openId ? { 'data-open': '' } : {})}
            {...(quiet ? { 'data-quiet': '' } : {})}
            data-keeps-drawer
            onClick={() => {
              onOpen(item.id);
            }}
          >
            <span className={classes['tag']}>
              <TagBadge tag={tagOf(item)} fill />
            </span>
            <span className={classes['title']}>
              {item.kind === 'finding' ? item.finding.title : item.entry.title}
            </span>
            <span className={classes['end']} title={endOf(item)}>
              {endOf(item)}
            </span>
            <span className={classes['chevron']} aria-hidden>
              <IconChevronRight size={14} stroke={1.5} />
            </span>
          </button>
        );
      })}
    </RaisedPanel>
  );
}
