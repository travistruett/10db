import type { ActivityRow, ProjectId } from '@10db/contracts';
import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Indicator,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { IconHistory, IconSearch } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import {
  useActivityAttention,
  useActivityRows,
  useMarkActivitySeen,
} from '../../daemon/activity-queries';
import { useNow } from '../../shell/relative';
import { SurfaceDrawer } from '../../shell/surface-drawer';
import { ControlSize } from '../../shell/control-size';
import classes from './activity-drawer.module.css';
import { activityRowKey, ActivityItem } from './activity-row-item';
import { dayOf } from './activity-words';

/** How many notices show at first, and how many more each Show More adds. */
const FIRST_SHOWN = 20;
const MORE_SHOWN = 20;

/**
 * The Factory's Activity button and its drawer: the notices that tell the builder something and ask nothing (a
 * deleted empty branch, work skipped while they were away), newest first, for the project the Factory shows or
 * every project. Most of the time none of it matters, so it waits behind the button rather than on the page. The
 * rows stand under their day, a press opens one in place, and a search narrows the list. It is a log, never
 * counted and never answered.
 */
export function ActivityButton({ project }: { readonly project: ProjectId | null }) {
  const [opened, setOpened] = useState(false);
  const attention = useActivityAttention();
  const seen = useMarkActivitySeen();
  // Open, the builder is looking at it: the dot comes back on closing if something changed meanwhile.
  const dot = attention && !opened;
  return (
    <>
      <Indicator disabled={!dot} inline size={8} offset={4} color="red" processing={false}>
        <Tooltip label="Activity" position="bottom">
          <ActionIcon
            size={ControlSize.Toolbar}
            variant={opened ? 'light' : 'subtle'}
            color="gray"
            aria-label={dot ? 'Activity, something changed' : 'Activity'}
            aria-expanded={opened}
            // A press on it while the drawer is open closes the drawer once, by the click.
            data-keeps-drawer
            onClick={() => {
              if (!opened && attention) seen.mutate();
              setOpened((was) => !was);
            }}
          >
            <IconHistory size={16} stroke={1.6} />
          </ActionIcon>
        </Tooltip>
      </Indicator>
      <SurfaceDrawer
        opened={opened}
        onClose={() => {
          setOpened(false);
        }}
        label="Activity"
        title="Activity"
      >
        {opened ? <ActivityList project={project} /> : null}
      </SurfaceDrawer>
    </>
  );
}

/** What the list keeps: everything, what 10db decided for the builder, or what agents did. */
const Shown = { All: 'all', Decided: 'decided', Agents: 'agents' } as const;
type Shown = (typeof Shown)[keyof typeof Shown];
const SHOWN = [
  { value: Shown.All, label: 'All' },
  { value: Shown.Decided, label: 'Decided For You' },
  { value: Shown.Agents, label: 'Agents' },
];

/** How long the search waits after the last keystroke before it asks again. */
const SEARCH_PAUSE_MS = 250;

/** The rows in their order, cut where the day changes. */
function byDay(rows: readonly ActivityRow[], now: number) {
  const days: { readonly day: string; readonly rows: ActivityRow[] }[] = [];
  for (const row of rows) {
    const day = dayOf(row.at, now);
    const last = days.at(-1);
    if (last?.day === day) last.rows.push(row);
    else days.push({ day, rows: [row] });
  }
  return days;
}

function ActivityList({ project }: { readonly project: ProjectId | null }) {
  const now = useNow();
  const navigate = useNavigate({ from: '/factory' });
  const [text, setText] = useState('');
  const [typed] = useDebouncedValue(text.trim(), SEARCH_PAUSE_MS);
  const [kept, setKept] = useState<Shown>(Shown.All);
  const rows = useActivityRows({
    ...(project === null ? {} : { project }),
    ...(typed === '' ? {} : { q: typed }),
    ...(kept === Shown.Decided ? { decided: 'true' as const } : {}),
    ...(kept === Shown.Agents ? { agents: 'true' as const } : {}),
  });
  const [limit, setLimit] = useState(FIRST_SHOWN);
  const all = rows.rows;
  const shown = all.slice(0, limit);
  const more = all.length > limit || rows.hasMore;
  return (
    <Stack gap="sm">
      <TextInput
        size="xs"
        placeholder="Search"
        aria-label="Search activity"
        // The daemon takes at most 200 characters of search.
        maxLength={200}
        leftSection={<IconSearch size={14} stroke={1.6} />}
        value={text}
        onChange={(event) => {
          setText(event.currentTarget.value);
          setLimit(FIRST_SHOWN);
        }}
      />
      <SegmentedControl
        size="xs"
        fullWidth
        aria-label="Show"
        data={SHOWN}
        value={kept}
        onChange={(value) => {
          setKept(value);
          setLimit(FIRST_SHOWN);
        }}
      />
      {rows.error ? (
        <Alert color="red" title="Couldn't load activity">
          {rows.error.message}
        </Alert>
      ) : null}
      {!rows.isPending && all.length === 0 ? (
        <Text size="sm" c="dimmed">
          {typed !== ''
            ? 'No activity matches the search.'
            : kept === Shown.All
              ? 'Nothing has happened yet.'
              : kept === Shown.Agents
                ? 'No agent has changed anything yet.'
                : '10db has decided nothing for you yet.'}
        </Text>
      ) : null}
      {shown.length > 0 ? (
        <Box mx={-12}>
          {byDay(shown, now).map(({ day, rows: ofDay }) => (
            <section key={day} aria-label={day}>
              <h3 className={classes['day']}>{day}</h3>
              <ul className={classes['list']}>
                {ofDay.map((row) => (
                  <ActivityItem
                    key={activityRowKey(row)}
                    row={row}
                    title={row.taskId === null ? null : (rows.taskTitles[row.taskId] ?? null)}
                    showProject={project === null}
                    // The task opens over Factory's live page, so closing it comes back to the open row.
                    onViewTask={(task) => {
                      void navigate({
                        search: (prev) => ({
                          ...(prev.project === undefined ? {} : { project: prev.project }),
                          task,
                        }),
                      });
                    }}
                  />
                ))}
              </ul>
            </section>
          ))}
        </Box>
      ) : null}
      {more ? (
        <Box>
          <Button
            variant="subtle"
            size="xs"
            loading={rows.loadingMore}
            onClick={() => {
              // Never past what has loaded, so a failed page does not make the next one jump.
              const next = Math.min(limit, all.length) + MORE_SHOWN;
              setLimit(next);
              if (next > all.length) rows.loadMore();
            }}
          >
            Show More
          </Button>
        </Box>
      ) : null}
      {rows.moreError ? (
        <Text size="xs" c="red">
          {`Couldn't load more: ${rows.moreError.message}`}
        </Text>
      ) : null}
    </Stack>
  );
}
