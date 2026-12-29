import type { ProjectPart, ProjectPartsDto, ProjectViewDto, TaggedRecord } from '@10db/contracts';
import {
  ActionIcon,
  Box,
  filterTreeData,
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
  isHeading,
  partAt,
  partFinder,
  placeNodes,
  trailTo,
} from './knowledge-places';
import classes from './parts-panel.module.css';
import { useBelowParts } from './use-below-parts';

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
        None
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

/** The nodes that hold others. */
const holding = (nodes: readonly TreeNodeData[]): string[] =>
  nodes.flatMap((node) =>
    node.children === undefined ? [] : [node.value, ...holding(node.children)],
  );
const allOpen = (values: readonly string[]): Record<string, boolean> =>
  Object.fromEntries(values.map((value) => [value, true]));

/**
 * The project as a tree: all of the list's records, those for the whole project, then each part of the
 * repository with how many of the current records name it, hold it or are in it. Choosing a node narrows the
 * lists to it.
 */
export function PartsPanel({
  project,
  tree: read,
  records,
  what,
  place,
  onPlace,
}: {
  readonly project: ProjectViewDto;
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
  const holders = (chosen === null ? [] : trailTo(chosen, read.parts))
    .filter((p) => !p.file)
    .map((p) => p.path);
  const { below, open } = useBelowParts(project, query, holders);
  // What the builder opened or closed; the folders that hold the chosen place are open until closed by hand.
  const [opened, setOpened] = useState<Readonly<Record<string, boolean>>>({});
  // A search opens everything that holds a match, and what is closed or opened during it is forgotten with it.
  const [inSearch, setInSearch] = useState<Readonly<Record<string, boolean>>>({});
  const finds = useMemo(() => partFinder(project.repoPath), [project.repoPath]);
  // Memoized because the tree starts over on new data (`useFolderPaths` says why), not for speed.
  const all = useMemo<TreeNodeData[]>(
    () => [
      { value: ALL_RECORDS, label: `All ${what[0]?.toUpperCase() ?? ''}${what.slice(1)}` },
      ...placeNodes(read, records, place, below),
    ],
    [read, records, place, what, below],
  );
  const counts = new Map(
    [ALL_RECORDS, EVERYWHERE, ...read.gone, ...read.parts.map((p) => p.path)].map((at) => [
      at,
      countAt(at, records),
    ]),
  );
  const byPath = new Map(read.parts.map((p) => [p.path, p]));
  const searching = query.trim() !== '';
  const data = useMemo(
    () => (searching ? filterTreeData(all, query, finds) : all),
    [searching, all, query, finds],
  );
  const toggle = (value: string, expanded: boolean): void => {
    if (expanded) open([value]);
    (searching ? setInSearch : setOpened)((held) => ({ ...held, [value]: expanded }));
  };
  // Held here, since the tree's own state forgets a node each time its data comes without it.
  const tree = useTree({
    expandedState: searching
      ? { ...allOpen(holding(data)), ...inSearch }
      : { ...allOpen([GONE, ...holders]), ...opened },
    onNodeExpand: (value) => {
      toggle(value, true);
    },
    onNodeCollapse: (value) => {
      toggle(value, false);
    },
  });
  return (
    <Stack gap={12}>
      <PanelSearch
        aria-label={`Find a part of ${project.name}`}
        placeholder={`Find a part of ${project.name}`}
        value={query}
        onChange={(e) => {
          setQuery(e.currentTarget.value);
          setInSearch({});
        }}
      />
      <ScrollArea.Autosize
        className={classes['list'] ?? ''}
        type="hover"
        scrollbars="y"
        // The bar gets a strip of its own beside the rows, only while there is something to scroll.
        offsetScrollbars="present"
        classNames={{ content: classes['rows'] ?? '' }}
      >
        <Tree
          aria-label={`Parts of ${project.name}`}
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
                if (isHeading(node.value)) tree.toggleExpanded(node.value);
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
