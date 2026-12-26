import {
  AreaRole,
  pageLabel,
  type AreaDef,
  type PageRow,
  type SplitRow,
  type WorkbenchSetupAreas,
} from '@10db/contracts';
import {
  Box,
  Button,
  Checkbox,
  Code,
  Collapse,
  Divider,
  Group,
  Paper,
  Stack,
  Text,
  Title,
  Tooltip,
} from '@mantine/core';
import type { DataTableColumn } from 'mantine-datatable';
import { RecordTable } from '../../../shell/record-table';
import { IconChevronRight } from '@tabler/icons-react';
import { Fragment, useId, useState } from 'react';
import { CountBadge } from '../../../shell/count-badge';
import { TickCard, TickRow } from '../tick-list';
import { filesOf, groupPages, type Rename } from './setup-groups';

interface SuggestionRowsProps {
  readonly pages: readonly PageRow[];
  readonly splits: readonly SplitRow[];
  readonly unticked: readonly string[];
  readonly onTick: (name: string, ticked: boolean) => void;
  readonly onTickMany: (names: readonly string[], ticked: boolean) => void;
  readonly rebuilding: boolean;
}

const SHOWN_PARTS = 3;

/** What a split makes, and what its open tasks get: "server (core), api, web and 1 more · 2 open tasks get all of them". */
function splitLine(row: SplitRow): string {
  const [core, ...parts] = row.into;
  const shown = parts.slice(0, SHOWN_PARTS).map((p) => p.name);
  const more = parts.length - shown.length;
  const tasks =
    row.tasks === 0
      ? ''
      : ` · ${String(row.tasks)} open ${row.tasks === 1 ? 'task gets' : 'tasks get'} all of them`;
  return `${core?.name ?? row.from} (core), ${shown.join(', ')}${more > 0 ? ` and ${String(more)} more` : ''}${tasks}`;
}

const COLUMN_WIDTHS = { page: 190, route: 190 } as const;

/** One group's pages as a compact table: a tick and the page's name, its route, its own folder and the count of the rest. */
function PageTable({
  pages,
  isTicked,
  onTick,
}: {
  readonly pages: readonly PageRow[];
  readonly isTicked: (name: string) => boolean;
  readonly onTick: (name: string, ticked: boolean) => void;
}) {
  const columns: DataTableColumn<PageRow>[] = [
    {
      accessor: 'name',
      title: 'Page',
      width: COLUMN_WIDTHS.page,
      render: (page) => (
        <Checkbox
          size="xs"
          label={pageLabel(page)}
          checked={isTicked(page.name)}
          onChange={(event) => {
            onTick(page.name, event.currentTarget.checked);
          }}
        />
      ),
    },
    {
      accessor: 'route',
      title: 'Route',
      width: COLUMN_WIDTHS.route,
      render: (page) => (
        <Text size="xs" c="dimmed" ff="monospace" truncate>
          {page.route ?? 'No route'}
        </Text>
      ),
    },
    {
      accessor: 'folders',
      title: 'Files',
      render: (page) => {
        const { folder, more } = filesOf(page);
        return (
          <Tooltip
            multiline
            maw={520}
            label={
              <Stack gap={0}>
                {page.folders.map((f) => (
                  <Text key={f} size="xs" ff="monospace" style={{ overflowWrap: 'anywhere' }}>
                    {f}
                  </Text>
                ))}
              </Stack>
            }
          >
            <Group gap={6} wrap="nowrap">
              <Text size="xs" c="dimmed" ff="monospace" truncate style={{ minWidth: 0 }}>
                {folder}
              </Text>
              {more === 0 ? null : (
                <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
                  {`+${String(more)} more`}
                </Text>
              )}
            </Group>
          </Tooltip>
        );
      },
    },
  ];
  return (
    <RecordTable<PageRow>
      aria-label="Pages"
      records={[...pages]}
      columns={columns}
      idAccessor="name"
      backgroundColor="transparent"
      withTableBorder={false}
      noHeader
      verticalSpacing={4}
      horizontalSpacing="md"
      highlightOnHover
    />
  );
}

/**
 * The setup's suggestions as one bordered card: the new pages in a compact table grouped by where they
 * live (each group with a tick for all of it, Select All and None above), then a row per area that
 * splits along its packages (every open task naming it then names all the parts, so none loses a
 * file). A page unticked here is left out: it is not made, and not asked for again. Only a rebuild
 * makes a page, so with no rebuild every page row reads unticked; a split applies either way.
 */
function SuggestionRows({
  pages,
  splits,
  unticked,
  onTick,
  onTickMany,
  rebuilding,
}: SuggestionRowsProps) {
  if (pages.length === 0 && splits.length === 0) return null;
  const isTicked = (name: string) => rebuilding && !unticked.includes(name);
  const groups = groupPages(pages);
  const tickedCount = pages.filter((p) => isTicked(p.name)).length;
  const allNames = pages.map((p) => p.name);
  return (
    <Stack gap="sm">
      {pages.length === 0 ? null : (
        <Stack gap={6}>
          <Group justify="space-between">
            <Title order={5}>Pages</Title>
            <Group gap="xs">
              <Text
                size="xs"
                c="dimmed"
              >{`${String(tickedCount)} of ${String(pages.length)} ticked`}</Text>
              <Button
                variant="subtle"
                color="gray"
                size="compact-xs"
                disabled={tickedCount === pages.length}
                onClick={() => {
                  onTickMany(allNames, true);
                }}
              >
                Select All
              </Button>
              <Button
                variant="subtle"
                color="gray"
                size="compact-xs"
                disabled={tickedCount === 0}
                onClick={() => {
                  onTickMany(allNames, false);
                }}
              >
                None
              </Button>
            </Group>
          </Group>
          <Paper withBorder radius="md" style={{ overflow: 'hidden' }}>
            {groups.map((group, i) => {
              const names = group.pages.map((p) => p.name);
              const on = names.filter(isTicked).length;
              return (
                <Fragment key={group.key}>
                  {i > 0 ? <Divider /> : null}
                  <Group
                    gap="sm"
                    px="md"
                    py={6}
                    wrap="nowrap"
                    bg="var(--mantine-color-default-hover)"
                  >
                    <Checkbox
                      size="xs"
                      aria-label={`All ${group.title} pages`}
                      checked={on === names.length}
                      indeterminate={on > 0 && on < names.length}
                      onChange={(event) => {
                        onTickMany(names, event.currentTarget.checked);
                      }}
                    />
                    <Text size="sm" fw={600}>
                      {group.title}
                    </Text>
                    {group.prefix === null ? null : (
                      <Text size="xs" c="dimmed" ff="monospace" style={{ flexShrink: 0 }}>
                        {group.prefix}
                      </Text>
                    )}
                    <Text size="xs" c="dimmed">{`${String(on)} of ${String(names.length)}`}</Text>
                  </Group>
                  <PageTable pages={group.pages} isTicked={isTicked} onTick={onTick} />
                </Fragment>
              );
            })}
          </Paper>
        </Stack>
      )}
      {splits.length === 0 ? null : (
        <TickCard>
          {splits.map((row) => (
            <TickRow
              key={`split:${row.from}`}
              label={`Split ${row.from} into ${String(row.into.length)} areas, one per package`}
              checked={!unticked.includes(row.from)}
              onChange={(on) => {
                onTick(row.from, on);
              }}
              notes={[splitLine(row)]}
            />
          ))}
        </TickCard>
      )}
    </Stack>
  );
}

export interface AreasSectionProps {
  readonly areas: WorkbenchSetupAreas;
  /** The list Apply would save, with the unticked pages folded back. */
  readonly result: readonly AreaDef[];
  readonly unticked: readonly string[];
  readonly onTick: (page: string, ticked: boolean) => void;
  readonly onTickMany: (pages: readonly string[], ticked: boolean) => void;
  /** The pages the project has that the rebuild reads by another name. */
  readonly renames: readonly Rename[];
  /** Whether Apply rebuilds the areas; without it only the rows show, since the list stays. */
  readonly rebuilding: boolean;
}

/** A line per page the rebuild reads by another name: "my-settings → My Settings". */
export function RenameList({ renames }: { readonly renames: readonly Rename[] }) {
  return (
    <Stack gap={4}>
      {renames.map((rename) => (
        <Text key={rename.from} size="sm" c="dimmed">
          {`${rename.from} → ${rename.to}`}
        </Text>
      ))}
    </Stack>
  );
}

/** One folded list under the changes: its name and count, opened in place. */
const Fold = {
  Kept: 'kept',
  Others: 'others',
  Renamed: 'renamed',
  LeftOut: 'left-out',
} as const;
type Fold = (typeof Fold)[keyof typeof Fold];

/**
 * The setup's Areas: the changes alone (each new page as a row the builder may untick), then what stays
 * as it is, the other areas and what was left out, each folded to a count that opens in place.
 */
export function AreasSection({
  areas,
  result,
  unticked,
  onTick,
  onTickMany,
  renames,
  rebuilding,
}: AreasSectionProps) {
  const [open, setOpen] = useState<Fold | null>(null);
  const id = useId();
  const rest = result.filter((a) => a.role !== AreaRole.Page);
  const folds = [
    { key: Fold.Kept, label: 'Kept as they are', count: areas.kept.length },
    { key: Fold.Others, label: 'Other areas', count: rest.length },
    { key: Fold.Renamed, label: 'Renamed', count: renames.length },
    { key: Fold.LeftOut, label: 'Left out', count: areas.skipped.length },
  ].filter((fold) => fold.count > 0);
  const toggle = (fold: Fold) => {
    setOpen((was) => (was === fold ? null : fold));
  };
  return (
    <Stack gap="sm" component="section" aria-label="Areas">
      <SuggestionRows
        pages={areas.pages}
        splits={areas.splits}
        unticked={unticked}
        onTick={onTick}
        onTickMany={onTickMany}
        rebuilding={rebuilding}
      />
      {!rebuilding ? null : (
        <>
          {folds.length === 0 ? null : (
            <Group gap="xs">
              {folds.map((fold) => (
                <Button
                  key={fold.key}
                  variant={open === fold.key ? 'light' : 'subtle'}
                  color="gray"
                  size="compact-sm"
                  aria-expanded={open === fold.key}
                  aria-controls={`${id}-${fold.key}`}
                  onClick={() => {
                    toggle(fold.key);
                  }}
                  rightSection={<CountBadge count={fold.count} />}
                  leftSection={
                    <IconChevronRight
                      size={14}
                      style={{
                        transform: open === fold.key ? 'rotate(90deg)' : undefined,
                        transition: 'transform 120ms',
                      }}
                    />
                  }
                >
                  {fold.label}
                </Button>
              ))}
            </Group>
          )}
          <Collapse expanded={open === Fold.Kept} id={`${id}-${Fold.Kept}`}>
            <Stack gap={4} pl="xs">
              {areas.kept.map((kept) => (
                <Text key={kept.name} size="sm" c="dimmed">
                  <Code>{kept.name}</Code> {kept.reason}
                </Text>
              ))}
            </Stack>
          </Collapse>
          <Collapse expanded={open === Fold.Others} id={`${id}-${Fold.Others}`}>
            <Stack gap={4} pl="xs">
              {rest.map((area) => (
                <Text key={area.name} size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
                  <Code>{area.name}</Code>
                  {area.role === AreaRole.Shared ? ' shared' : ''}
                  {area.catchAll === true ? ' catch-all' : ''}: {area.globs.join(' ')}
                </Text>
              ))}
            </Stack>
          </Collapse>
          <Collapse expanded={open === Fold.Renamed} id={`${id}-${Fold.Renamed}`}>
            <Box pl="xs">
              <RenameList renames={renames} />
            </Box>
          </Collapse>
          <Collapse expanded={open === Fold.LeftOut} id={`${id}-${Fold.LeftOut}`}>
            <Stack gap={4} pl="xs">
              {areas.skipped.map((skip) => (
                <Text key={`${skip.name}:${skip.reason}`} size="sm" c="dimmed">
                  {`${skip.name}: ${skip.reason}`}
                </Text>
              ))}
            </Stack>
          </Collapse>
        </>
      )}
    </Stack>
  );
}
