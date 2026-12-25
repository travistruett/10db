import type { ProjectPart, ProjectPartsDto, TaggedRecord } from '@10db/contracts';
import {
  ActionIcon,
  Box,
  filterTreeData,
  getTreeExpandedState,
  Group,
  Paper,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
  Tree,
  useTree,
  type TreeNodeData,
} from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { useMemo, useState, type ReactNode } from 'react';
import { PageLoading, PageLoadingShape, SKELETON_ON_PANEL } from '../../shell/page-loading';
import { PanelSearch } from '../../shell/panel-search';
import {
  ALL_RECORDS,
  countAt,
  EVERYWHERE,
  GONE,
  isBusy,
  partAt,
  partMatches,
  placeNodes,
  trailTo,
} from './knowledge-places';
import classes from './parts-panel.module.css';

/** How many records are at a part; a busy part with none says so, since that is where one is missing. */
function CountAt({
  count,
  part,
  recentChanges,
  what,
}: {
  readonly count: number;
  readonly part: ProjectPart | undefined;
  readonly recentChanges: number;
  readonly what: string;
}) {
  if (count > 0)
    return (
      <Text size="xs" c="dimmed">
        {count}
      </Text>
    );
  if (part === undefined || !isBusy(part, recentChanges)) return null;
  return (
    <Tooltip
      label={`${String(part.changes.length)} of the last ${String(recentChanges)} changes were here, and no ${what} name it`}
    >
      <Text size="xs" c="yellow">
        none
      </Text>
    </Tooltip>
  );
}

/**
 * A list and, at its left, the tree that narrows it, as the two panes of one card. The tree's pane keeps its
 * width while the tree loads, so the list never moves.
 */
export function PartsCard({
  tree,
  children,
}: {
  /** The tree's pane; null leaves the card to the list. */
  readonly tree: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <Paper variant="raised" radius="md" className={classes['card'] ?? ''}>
      <Group align="stretch" wrap="nowrap" gap={0}>
        {tree === null ? null : (
          <Box className={classes['pane'] ?? ''}>
            <Box className={classes['stuck'] ?? ''}>{tree}</Box>
          </Box>
        )}
        <Box flex={1} miw={0}>
          {children}
        </Box>
      </Group>
    </Paper>
  );
}

/** What stands in the tree's pane until the parts are read. */
export function PartsLoading() {
  return (
    <Box {...(SKELETON_ON_PANEL === undefined ? {} : { className: SKELETON_ON_PANEL })} p={6}>
      <PageLoading shape={PageLoadingShape.Lines} rows={6} label="Loading the parts" />
    </Box>
  );
}

/**
 * The project as a tree: all of the list's records, those for the whole project, then each part of the
 * repository with how many of the current records name it, hold it or are in it. Choosing a node narrows the
 * lists to it.
 */
export function PartsPanel({
  projectName,
  tree: read,
  records,
  what,
  place,
  onPlace,
}: {
  readonly projectName: string;
  readonly tree: ProjectPartsDto;
  /** The records counted: the shown tab's. */
  readonly records: readonly TaggedRecord[];
  /** "principles" / "decisions". */
  readonly what: string;
  readonly place: string;
  readonly onPlace: (place: string) => void;
}) {
  const [query, setQuery] = useState('');
  // The chosen part is in sight from the start, whichever parts hold it.
  const chosen = partAt(place);
  const tree = useTree({
    initialExpandedState: {
      [GONE]: true,
      ...Object.fromEntries(
        (chosen === null ? [] : trailTo(chosen, read.parts)).map((p) => [p.path, true]),
      ),
    },
  });
  const all = useMemo<TreeNodeData[]>(
    () => [
      { value: ALL_RECORDS, label: `All ${what[0]?.toUpperCase() ?? ''}${what.slice(1)}` },
      ...placeNodes(read, records, place),
    ],
    [read, records, place, what],
  );
  const counts = useMemo(
    () =>
      new Map(
        [ALL_RECORDS, EVERYWHERE, ...read.gone, ...read.parts.map((p) => p.path)].map((at) => [
          at,
          countAt(at, records),
        ]),
      ),
    [read, records],
  );
  const byPath = useMemo(() => new Map(read.parts.map((p) => [p.path, p])), [read]);
  const search = (next: string): void => {
    setQuery(next);
    if (next.trim() === '') tree.setExpandedState({ [GONE]: true });
    else tree.setExpandedState(getTreeExpandedState(filterTreeData(all, next, partMatches), '*'));
  };
  const data = query.trim() === '' ? all : filterTreeData(all, query, partMatches);
  return (
    <Stack gap={12}>
      <PanelSearch
        aria-label={`Find a part of ${projectName}`}
        placeholder={`Find a part of ${projectName}`}
        value={query}
        onChange={(e) => {
          search(e.currentTarget.value);
        }}
      />
      <ScrollArea.Autosize mah="calc(100dvh - 290px)" type="hover">
        <Tree
          aria-label={`Parts of ${projectName}`}
          data={data}
          tree={tree}
          levelOffset="md"
          expandOnClick={false}
          renderNode={({ node, expanded, hasChildren, elementProps }) => (
            <Group
              {...elementProps}
              gap={4}
              wrap="nowrap"
              className={`${elementProps.className} ${classes['row'] ?? ''}`}
              {...(node.value === place ? { 'data-chosen': true } : {})}
              {...(node.value.startsWith('/') ? {} : { title: node.value })}
              onClick={(event) => {
                elementProps.onClick(event);
                if (node.value === GONE) tree.toggleExpanded(GONE);
                else {
                  onPlace(node.value);
                  if (hasChildren) tree.expand(node.value);
                }
              }}
            >
              <ActionIcon
                component="span"
                size={18}
                variant="transparent"
                c="dimmed"
                style={{ visibility: hasChildren ? 'visible' : 'hidden' }}
                onClick={(event) => {
                  event.stopPropagation();
                  tree.toggleExpanded(node.value);
                }}
              >
                <IconChevronRight
                  size={14}
                  style={{ transform: expanded ? 'rotate(90deg)' : 'none' }}
                />
              </ActionIcon>
              <Text size="sm" truncate className={classes['name'] ?? ''}>
                {node.label}
              </Text>
              <CountAt
                count={counts.get(node.value) ?? 0}
                part={byPath.get(node.value)}
                recentChanges={read.recentChanges}
                what={what}
              />
            </Group>
          )}
        />
      </ScrollArea.Autosize>
    </Stack>
  );
}
