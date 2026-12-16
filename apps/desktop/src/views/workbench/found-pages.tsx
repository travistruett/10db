import {
  pageLabel,
  setupAreasProblem,
  type PageRow,
  type ProjectDto,
  type ProjectPatch,
  type WorkbenchSetupDto,
} from '@10db/contracts';
import { ActionIcon, Button, Group, Stack, Text, Title, Tooltip } from '@mantine/core';
import { IconSparkles, IconX } from '@tabler/icons-react';
import { useQueryClient } from '@tanstack/react-query';
import { DataTable } from 'mantine-datatable';
import { useState } from 'react';
import { passKeys, setupKeys, useWorkbenchSetup } from '../../daemon/pass-queries';
import { usePatchProject } from '../../daemon/queries';
import { RaisedPanel } from '../../shell/raised-panel';
import {
  LAST_COLUMN_PX,
  LEAD_COLUMN_PX,
  PAGE_TABLE_LOOK,
  ROUTE_COLUMN_WIDTH,
} from './page-columns';
import { addPagesPatch, dismissPagePatch, settledSetup } from './setup/setup-rules';

/** How many found pages show before Show More. */
const FOUND_SHOWN = 3;

/**
 * The pages the repository has that the project lacks and the builder has not left out, at the top of the start
 * page: Add puts one in the project's areas, Dismiss leaves it out so it is not offered again, Add All takes them all.
 * Each is the setup's one `PATCH` (`addPagesPatch`, `dismissPagePatch`); the setup modal stays for the full review.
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
  const queryClient = useQueryClient();
  const patch = usePatchProject(project.id);
  const [all, setAll] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (pages.length === 0 || setup === undefined) return null;
  const send = (body: ProjectPatch | null): void => {
    setProblem(null);
    if (body === null) return;
    const areasProblem =
      body.areas === undefined
        ? null
        : setupAreasProblem(
            body.areas,
            project.hazards.map((h) => h.name),
          );
    if (areasProblem !== null) {
      setProblem(`${areasProblem} Open Scan for Pages to review the areas.`);
      return;
    }
    patch.mutate(body, {
      onError: () => {
        void queryClient.invalidateQueries({ queryKey: setupKeys.of(project.id) });
      },
      onSuccess: (saved) => {
        queryClient.setQueryData<WorkbenchSetupDto>(setupKeys.of(project.id), (old) =>
          old === undefined ? old : settledSetup(old, saved),
        );
        void queryClient.invalidateQueries({ queryKey: setupKeys.of(project.id) });
        void queryClient.invalidateQueries({ queryKey: passKeys.start(project.id) });
      },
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
            send(
              addPagesPatch(
                setup,
                setup.current.areas,
                pages.map((page) => page.name),
              ),
            );
          }}
        >
          Add All
        </Button>
      </Group>
      <RaisedPanel>
        <DataTable<PageRow>
          aria-label="Pages found in the code"
          records={[...shown]}
          idAccessor="name"
          noHeader
          {...PAGE_TABLE_LOOK}
          columns={[
            {
              // Where Pages has its checkbox: a mark that says the page is not in the project yet.
              accessor: 'mark',
              width: LEAD_COLUMN_PX,
              render: () => (
                <IconSparkles
                  size={14}
                  stroke={1.5}
                  color="var(--mantine-color-dimmed)"
                  aria-hidden
                  style={{ display: 'block' }}
                />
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
                <Group gap={4} justify="flex-end" wrap="nowrap">
                  <Button
                    size="compact-xs"
                    variant="default"
                    disabled={patch.isPending || refreshing}
                    onClick={() => {
                      send(addPagesPatch(setup, setup.current.areas, [page.name]));
                    }}
                  >
                    Add
                  </Button>
                  <Tooltip label="Dismiss: don't offer it again" withArrow>
                    <ActionIcon
                      variant="subtle"
                      color="gray"
                      size="sm"
                      aria-label={`Dismiss ${pageLabel(page)}`}
                      disabled={patch.isPending || refreshing}
                      onClick={() => {
                        send(dismissPagePatch(setup, page.name));
                      }}
                    >
                      <IconX size={14} />
                    </ActionIcon>
                  </Tooltip>
                </Group>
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
