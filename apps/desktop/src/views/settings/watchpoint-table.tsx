import {
  isNoisyWatchpoint,
  type WatchpointCostDto,
  type WatchpointCoverage,
} from '@10db/contracts';
import { Box, Code, Group, Switch, Text, Tooltip } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { CoverageCount } from './watchpoint-cells';
import {
  Fader,
  FaderLevel,
  FaderNames,
  FADER_WIDTH,
  levelLabel,
  levelTone,
} from './watchpoint-fader';
import { LADDER } from './watchpoint-ladder';
import classes from './watchpoint-table.module.css';

/** One watchpoint as the table draws it; a page builds these from its own lists and keeps the saving to itself. */
export interface WatchpointTableRow {
  readonly key: string;
  readonly label: string;
  readonly why: string;
  readonly globs: readonly string[];
  readonly coverage: WatchpointCoverage | undefined;
  readonly level: FaderLevel;
  /** The card comes only on risky changes. */
  readonly risky: boolean;
  readonly cost: WatchpointCostDto | undefined;
  /** What marks the row beside its name: "This Project", "set here". */
  readonly marks?: ReactNode;
  /** What Off means for this row, for its stop's tooltip. */
  readonly offGets: string;
  /** Why the row can't be turned off, when it can't. */
  readonly offUnavailable?: string;
}

/** The bands that hold rows, loudest first; Off folds at the bottom. */
const BAND_ORDER: readonly FaderLevel[] = [
  FaderLevel.Hold,
  FaderLevel.Ask,
  FaderLevel.Review,
  FaderLevel.Show,
];

/** The table's column titles and widths, which its placeholder draws too while the lists are read. */
export const WATCHPOINT_LOADING_COLUMNS = [
  { title: 'Watchpoint' },
  { title: 'When It Matches', width: FADER_WIDTH + 40 },
  { title: 'Cards, 14 Days', width: 130 },
] as const;

const SORT_KEY = '10db.watchpoints.sort-by-loudness';

/** Sort by Loudness is on until the builder turns it off; the choice is kept in this window. */
export function useSortByLoudness(): readonly [boolean, (next: boolean) => void] {
  const [sorted, setSorted] = useState(() => {
    try {
      return window.localStorage.getItem(SORT_KEY) !== 'off';
    } catch {
      return true;
    }
  });
  const set = (next: boolean) => {
    setSorted(next);
    try {
      if (next) window.localStorage.removeItem(SORT_KEY);
      else window.localStorage.setItem(SORT_KEY, 'off');
    } catch {
      // The choice stands for this window only.
    }
  };
  return [sorted, set];
}

const count = (n: number, noun: string): string => `${String(n)} ${noun}${n === 1 ? '' : 's'}`;

function bandTotal(level: FaderLevel, rows: readonly WatchpointTableRow[]): string {
  if (level === FaderLevel.Show) return 'No cards';
  return `${count(
    rows.reduce((sum, row) => sum + (row.cost?.cards ?? 0), 0),
    'card',
  )} in 14 days`;
}

/** The files a watchpoint covers, then its first path; the rest of the paths are one hover away. */
function Reach({ row }: { readonly row: WatchpointTableRow }) {
  const [first] = row.globs;
  return (
    <>
      <Box style={{ flex: 'none' }}>
        <CoverageCount coverage={row.coverage} />
      </Box>
      {first === undefined ? null : (
        <Tooltip
          withinPortal
          multiline
          label={
            <Box>
              {row.globs.map((glob) => (
                <Text key={glob} size="xs" ff="monospace">
                  {glob}
                </Text>
              ))}
            </Box>
          }
        >
          <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
            <Code
              style={{
                minWidth: 76,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {first}
            </Code>
            {row.globs.length > 1 ? (
              <Text size="xs" c="dimmed" style={{ flex: 'none' }}>
                {`+${String(row.globs.length - 1)}`}
              </Text>
            ) : null}
          </Group>
        </Tooltip>
      )}
    </>
  );
}

/** The last 14 days' cards as a bar, scaled to the busiest row, with the count beside it. */
function Noise({ row, busiest }: { readonly row: WatchpointTableRow; readonly busiest: number }) {
  if (row.level === FaderLevel.Off)
    return (
      <Text size="xs" c="dimmed">
        Off
      </Text>
    );
  const cards = row.cost?.cards ?? 0;
  const noisy = isNoisyWatchpoint({ cards, waved: cards - (row.cost?.sentBack ?? 0) });
  const width = cards === 0 ? 2 : Math.max(4, Math.round((cards / busiest) * 48));
  return (
    <Tooltip
      label={noisy ? 'Noisy: most of its cards were waved through' : count(cards, 'card')}
      withinPortal
    >
      <Group gap={10} wrap="nowrap" data-testid="noise">
        <Box
          className={classes['bar']}
          style={{ width }}
          {...(noisy ? { 'data-noisy': '' } : {})}
        />
        <Text size="xs" {...(noisy ? { c: 'yellow' } : { c: 'dimmed' })}>
          {cards}
        </Text>
      </Group>
    </Tooltip>
  );
}

function Row({
  row,
  busiest,
  added,
  pending,
  onOpen,
  onLevel,
}: {
  readonly row: WatchpointTableRow;
  readonly busiest: number;
  readonly added: boolean;
  readonly pending: boolean;
  readonly onOpen: (key: string) => void;
  readonly onLevel: (key: string, level: FaderLevel) => void;
}) {
  const off = row.level === FaderLevel.Off;
  const open = () => {
    onOpen(row.key);
  };
  return (
    <Box
      role="row"
      aria-label={row.label}
      tabIndex={0}
      className={classes['row']}
      data-open=""
      data-keeps-drawer=""
      data-watchpoint-key={row.key}
      {...(added ? { 'data-added': '' } : {})}
      onClick={open}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          open();
        }
      }}
    >
      <Group role="cell" gap="md" wrap="nowrap" style={{ minWidth: 0, overflow: 'hidden' }}>
        <Text
          size="sm"
          fw={600}
          title={row.why === '' ? undefined : row.why}
          style={{ flex: 'none', maxWidth: '55%' }}
          truncate
          {...(off ? { c: 'dimmed' } : {})}
        >
          {row.label}
        </Text>
        {row.marks}
        <Reach row={row} />
      </Group>
      <Box
        role="cell"
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        <Fader
          level={row.level}
          risky={row.risky}
          disabled={pending}
          ariaLabel={`When ${row.label} matches`}
          offGets={row.offGets}
          unavailable={row.offUnavailable === undefined ? {} : { off: row.offUnavailable }}
          onPick={(level) => {
            onLevel(row.key, level);
          }}
        />
      </Box>
      <Box role="cell">
        <Noise row={row} busiest={busiest} />
      </Box>
    </Box>
  );
}

/**
 * The watchpoints, one line each: name and reach, the fader, and the last 14 days' cards. In the builder's own order a
 * row never moves when its level changes; sorted by loudness the rows regroup into bands, loudest first, with Off
 * folded at the bottom, and a row whose level changes lands in its new band.
 */
export function WatchpointTable({
  rows,
  help,
  sorted,
  onSorted,
  addedKey,
  pending,
  offWhere,
  onOpen,
  onLevel,
}: {
  readonly rows: readonly WatchpointTableRow[];
  /** The help button beside the fader's header. */
  readonly help: ReactNode;
  readonly sorted: boolean;
  readonly onSorted: (next: boolean) => void;
  /** The row just added, marked for a moment. */
  readonly addedKey: string | null;
  readonly pending: boolean;
  /** Where Off applies, for the fold's name: "Off in Atlas". */
  readonly offWhere: string | null;
  readonly onOpen: (key: string) => void;
  readonly onLevel: (key: string, level: FaderLevel) => void;
}) {
  const [offOpen, setOffOpen] = useState(false);
  const busiest = Math.max(1, ...rows.map((r) => r.cost?.cards ?? 0));
  const draw = (row: WatchpointTableRow) => (
    <Row
      key={row.key}
      row={row}
      busiest={busiest}
      added={row.key === addedKey}
      pending={pending}
      onOpen={onOpen}
      onLevel={onLevel}
    />
  );
  const off = rows.filter((r) => r.level === FaderLevel.Off);
  return (
    <>
      <Box className={classes['tools']}>
        <Text size="sm" c="dimmed">
          {`${count(rows.length, 'watchpoint')}, ${sorted ? 'loudest first' : 'in your order'}`}
        </Text>
        <Switch
          label="Sort by Loudness"
          checked={sorted}
          onChange={(e) => {
            onSorted(e.currentTarget.checked);
          }}
        />
      </Box>
      <Box className={classes['panel']}>
        <Box role="table" aria-label="Watchpoints" style={{ paddingBottom: 8 }}>
          <Box role="row" className={classes['row']} data-head="">
            <Text role="columnheader" size="xs" fw={600} c="dimmed">
              Watchpoint
            </Text>
            <Box role="columnheader" style={{ width: FADER_WIDTH }}>
              <Group gap={4} wrap="nowrap" mb={4}>
                <Text size="xs" fw={600} c="dimmed">
                  When It Matches
                </Text>
                {help}
              </Group>
              <FaderNames />
            </Box>
            <Text role="columnheader" size="xs" fw={600} c="dimmed">
              Cards, 14 Days
            </Text>
          </Box>
          {sorted ? (
            <Box>
              {BAND_ORDER.map((level) => {
                const list = rows.filter((r) => r.level === level);
                if (list.length === 0) return null;
                const gets = LADDER.find((rung) => rung.value === level)?.gets ?? '';
                return (
                  <Box
                    key={level}
                    role="rowgroup"
                    aria-label={levelLabel(level)}
                    className={classes['band']}
                  >
                    <Box className={classes['bandHead']} style={{ '--tone': levelTone(level) }}>
                      <Text size="sm" fw={650} style={{ flex: 'none' }}>
                        {levelLabel(level)}
                      </Text>
                      <Text size="xs" c="dimmed" truncate style={{ flex: 1 }}>
                        {gets}
                      </Text>
                      <Text size="xs" c="dimmed" style={{ flex: 'none' }}>
                        {bandTotal(level, list)}
                      </Text>
                    </Box>
                    {list.map(draw)}
                  </Box>
                );
              })}
              {off.length === 0 ? null : (
                <>
                  <Box
                    component="button"
                    type="button"
                    className={classes['fold']}
                    aria-expanded={offOpen}
                    onClick={() => {
                      setOffOpen(!offOpen);
                    }}
                  >
                    <IconChevronRight
                      size={14}
                      aria-hidden
                      style={{ transform: offOpen ? 'rotate(90deg)' : undefined }}
                    />
                    <span>{offWhere === null ? 'Off' : `Off in ${offWhere}`}</span>
                    {offOpen ? null : (
                      <Text size="sm" truncate span>
                        {off.map((r) => r.label).join(', ')}
                      </Text>
                    )}
                  </Box>
                  {offOpen ? off.map(draw) : null}
                </>
              )}
            </Box>
          ) : (
            rows.map(draw)
          )}
        </Box>
      </Box>
    </>
  );
}
