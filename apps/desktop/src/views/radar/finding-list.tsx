import { Badge } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { RaisedPanel } from '../../shell/raised-panel';
import { outcomeWords } from './finding-outcome';
import classes from './finding-list.module.css';
import { ItemTag, tagOf, type ReportItem } from './report-items';
import { SET_ASIDE_LABELS, SIZE_LABELS, isFolded } from './run-words';

const TAG_LABELS: Readonly<Record<ItemTag, string>> = {
  [ItemTag.Act]: 'Act',
  // "Try 3" would read as a third attempt.
  [ItemTag.Try]: 'Worth trying',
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

/** An item's tag as a small coloured badge: the drawer's head wears it. */
export function TagBadge({ tag }: { readonly tag: ItemTag }) {
  return (
    <Badge
      size="sm"
      variant={tag === ItemTag.Try ? 'outline' : 'light'}
      color={TAG_COLORS[tag]}
      tt="none"
    >
      {TAG_LABELS[tag]}
    </Badge>
  );
}

/** What a row says at its right: a finding's size, or what became of it; a filtered item's reason. */
function endOf(item: ReportItem): string {
  if (item.kind === 'aside') return SET_ASIDE_LABELS[item.entry.reason];
  return isFolded(item.finding.state)
    ? outcomeWords(item.finding.state)
    : SIZE_LABELS[item.finding.size];
}

const GROUPS: readonly {
  readonly tag: ItemTag;
  readonly gloss: string | null;
  readonly dot: string;
}[] = [
  { tag: ItemTag.Act, gloss: 'do these', dot: 'var(--mantine-color-blue-4)' },
  { tag: ItemTag.Try, gloss: null, dot: 'var(--mantine-color-blue-4)' },
  { tag: ItemTag.Watch, gloss: null, dot: 'var(--mantine-color-teal-4)' },
];

/** "set aside: 5 not in your stack, 1 other": the filtered items' reasons, counted. */
function reasonSummary(items: readonly ReportItem[]): string {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.kind !== 'aside') continue;
    const label = SET_ASIDE_LABELS[item.entry.reason].toLowerCase();
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const parts = [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([label, n]) => `${String(n)} ${label}`);
  return `set aside: ${parts.join(', ')}`;
}

function GroupHeader({
  label,
  count,
  gloss,
  dot,
  ring = false,
}: {
  readonly label: string;
  readonly count: number;
  readonly gloss: string | null;
  readonly dot: string;
  readonly ring?: boolean;
}) {
  return (
    <div className={classes['header']}>
      <span
        className={classes['dot']}
        style={ring ? { border: `1.5px solid ${dot}` } : { background: dot }}
        aria-hidden
      />
      <span className={classes['name']}>{label}</span>
      <span>{`· ${String(count)}${gloss === null ? '' : ` · ${gloss}`}`}</span>
    </div>
  );
}

function ItemRow({
  item,
  openId,
  onOpen,
}: {
  readonly item: ReportItem;
  readonly openId: string | null;
  readonly onOpen: (id: string) => void;
}) {
  const quiet = item.kind === 'aside' || isFolded(item.finding.state);
  const primary = !quiet && tagOf(item) === ItemTag.Act;
  return (
    <button
      type="button"
      id={item.id}
      className={classes['row']}
      {...(item.id === openId ? { 'data-open': '' } : {})}
      {...(quiet ? { 'data-quiet': '' } : {})}
      {...(primary ? { 'data-primary': '' } : {})}
      data-keeps-drawer
      onClick={() => {
        onOpen(item.id);
      }}
    >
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
}

/**
 * A report's items as one raised list under section headers (Act, Worth trying, Watch): each row says its title on up
 * to two lines and its size or outcome, and opens in the drawer. What the run set aside folds into one footer that
 * expands the filtered rows in place; a decided finding and a filtered item read dimmer.
 */
export function FindingList({
  items,
  openId,
  onOpen,
  filteredShown,
  onToggleFiltered,
}: {
  readonly items: readonly ReportItem[];
  /** The item the drawer shows, marked in the list. */
  readonly openId: string | null;
  readonly onOpen: (id: string) => void;
  /** Whether the filtered rows are open. */
  readonly filteredShown: boolean;
  readonly onToggleFiltered: () => void;
}) {
  const filtered = items.filter((item) => item.kind === 'aside');
  return (
    <RaisedPanel>
      <div className={classes['list']}>
        {GROUPS.map(({ tag, gloss, dot }) => {
          const rows = items.filter((item) => tagOf(item) === tag);
          if (rows.length === 0) return null;
          return (
            <section key={tag} aria-label={TAG_LABELS[tag]}>
              <GroupHeader
                label={TAG_LABELS[tag]}
                count={rows.length}
                gloss={gloss}
                dot={dot}
                ring={tag === ItemTag.Try}
              />
              {rows.map((item) => (
                <ItemRow key={item.id} item={item} openId={openId} onOpen={onOpen} />
              ))}
            </section>
          );
        })}
        {filtered.length > 0 && filteredShown ? (
          <section aria-label="Filtered">
            <GroupHeader
              label="Filtered"
              count={filtered.length}
              gloss={null}
              dot="var(--mantine-color-gray-5)"
            />
            {filtered.map((item) => (
              <ItemRow key={item.id} item={item} openId={openId} onOpen={onOpen} />
            ))}
          </section>
        ) : null}
        {filtered.length > 0 ? (
          <button
            type="button"
            className={classes['footer']}
            aria-expanded={filteredShown}
            data-keeps-drawer
            onClick={onToggleFiltered}
          >
            <span className={classes['toggle']}>
              {filteredShown ? 'Hide filtered' : `Show ${String(filtered.length)} filtered`}
              {filteredShown ? null : <IconChevronRight size={12} stroke={1.5} aria-hidden />}
            </span>
            {filteredShown ? null : (
              <span className={classes['summary']}>{`· ${reasonSummary(filtered)}`}</span>
            )}
          </button>
        ) : null}
      </div>
    </RaisedPanel>
  );
}
