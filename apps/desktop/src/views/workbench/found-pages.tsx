import { pageLabel, setupAreasProblem, type PageRow, type ProjectDto } from '@10db/contracts';
import { ActionIcon, Button, Group, Stack, Text, Title, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlus, IconX } from '@tabler/icons-react';
import { RecordTable } from '../../shell/record-table';
import { useState } from 'react';
import { useWorkbenchSetup } from '../../daemon/pass-queries';
import { RaisedPanel } from '../../shell/raised-panel';
import {
  LAST_COLUMN_PX,
  LEAD_COLUMN_PX,
  PAGE_TABLE_LOOK,
  ROUTE_COLUMN_WIDTH,
} from './page-columns';
import { addPages, dismissPagePatch } from './setup/setup-rules';
import { useSetupSave } from './setup/use-setup-save';

/** How many found pages show before Show More. */
const FOUND_SHOWN = 3;

/**
 * The pages the repository has that the project lacks and the builder has not left out, at the top of the start
 * page: Add puts one in the project's areas, Dismiss leaves it out so it is not offered again, Add All takes them all.
 * Each is the setup's one `PATCH` (`addPages`, `dismissPagePatch`); the setup modal stays for the full review. A page
 * of the project that adding turns into shared code is said in a toast, since this list may be gone by then.
 */
export function FoundPages({
  project,
  pages,
}: {
  readonly project: ProjectDto;
  /** The new pages, less those left out. */
  readonly pages: readonly PageRow[];
}) {
  // The start page's view reads the setup; this only uses what it read.
  const { data: setup, fetchStatus } = useWorkbenchSetup(project.id, false);
  const refreshing = fetchStatus !== 'idle';
  const patch = useSetupSave(project.id);
  const [all, setAll] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (pages.length === 0 || setup === undefined) return null;
  const add = (names: readonly string[]): void => {
    setProblem(null);
    const { patch: body, folded, refused } = addPages(setup, setup.current.areas, names);
    const why = refused.map(
      ({ page, holder }) =>
        `${pageLabel(page)} wasn’t added: ${pageLabel(holder)} holds part of it.`,
    );
    if (refused.length > 0) setProblem(why.join(' '));
    if (body === null) return;
    const areasProblem = setupAreasProblem(
      body.areas ?? [],
      project.hazards.map((h) => h.name),
    );
    if (areasProblem !== null) {
      setProblem(`${areasProblem}. Open Scan for Pages to review the areas.`);
      return;
    }
    patch.save(body, () => {
      for (const area of folded)
        notifications.show({
          title: `${pageLabel(area)} is no longer a page`,
          message:
            'It only held a folder of screens, which are pages of their own. Its files stay together as shared code.',
        });
    });
  };
  const shown = all ? pages : pages.slice(0, FOUND_SHOWN);
  const more = pages.length - shown.length;
  return (
    <Stack gap="xs" role="group" aria-label="Found in the code">
      <Group justify="space-between" align="center" gap="sm">
        <Group gap="xs" align="baseline">
          <Title order={4}>Found in the Code</Title>
          <Text size="sm" c="dimmed">
            {pages.length}
          </Text>
        </Group>
        <Button
          variant="default"
          size="xs"
          loading={patch.isPending}
          disabled={refreshing}
          onClick={() => {
            add(pages.map((page) => page.name));
          }}
        >
          Add All
        </Button>
      </Group>
      <RaisedPanel>
        <RecordTable<PageRow>
          aria-label="Pages found in the code"
          records={[...shown]}
          idAccessor="name"
          noHeader
          {...PAGE_TABLE_LOOK}
          columns={[
            {
              // Where Pages has its checkbox, and apart from Dismiss: a plus beside a cross reads as one mark.
              accessor: 'add',
              width: LEAD_COLUMN_PX,
              render: (page) => (
                <Tooltip label="Add to Pages" withArrow>
                  <ActionIcon
                    variant="subtle"
                    color="gray"
                    size="sm"
                    aria-label={`Add ${pageLabel(page)}`}
                    disabled={patch.isPending || refreshing}
                    onClick={() => {
                      add([page.name]);
                    }}
                  >
                    <IconPlus size={14} />
                  </ActionIcon>
                </Tooltip>
              ),
            },
            {
              accessor: 'name',
              render: (page) => (
                <Text size="sm" fw={500}>
                  {pageLabel(page)}
                </Text>
              ),
            },
            {
              accessor: 'route',
              width: ROUTE_COLUMN_WIDTH,
              render: (page) => (
                <Text size="xs" c="dimmed" ff="monospace" truncate>
                  {page.route ?? 'No route'}
                </Text>
              ),
            },
            {
              accessor: 'actions',
              textAlign: 'right',
              width: LAST_COLUMN_PX,
              render: (page) => (
                <Tooltip label="Dismiss: don't offer it again" withArrow>
                  <ActionIcon
                    variant="subtle"
                    color="gray"
                    size="sm"
                    ml="auto"
                    aria-label={`Dismiss ${pageLabel(page)}`}
                    disabled={patch.isPending || refreshing}
                    onClick={() => {
                      setProblem(null);
                      patch.save(dismissPagePatch(setup, page.name));
                    }}
                  >
                    <IconX size={14} />
                  </ActionIcon>
                </Tooltip>
              ),
            },
          ]}
        />
      </RaisedPanel>
      {more > 0 || all ? (
        <Group>
          <Button
            variant="subtle"
            size="compact-xs"
            onClick={() => {
              setAll(!all);
            }}
          >
            {all ? 'Show Fewer' : `Show ${String(more)} More`}
          </Button>
        </Group>
      ) : null}
      {(problem ?? patch.error?.message) ? (
        <Text size="xs" c="red" role="alert">
          {problem ?? patch.error?.message}
        </Text>
      ) : null}
    </Stack>
  );
}
