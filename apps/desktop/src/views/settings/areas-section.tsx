import { AreaRole, type ProjectDto } from '@10db/contracts';
import { Group, Menu, Stack, Text } from '@mantine/core';
import { IconSparkles } from '@tabler/icons-react';
import type { DataTableColumn } from 'mantine-datatable';
import { RecordTable } from '../../shell/record-table';
import { useRef, useState } from 'react';
import { ConfirmModal } from '../../shell/confirm-modal';
import { AreaDrawer } from './area-drawer';
import { useAreaOverlaps } from '../../daemon/area-overlap-queries';
import { useWorkbenchSetup } from '../../daemon/pass-queries';
import { CountBadge } from '../../shell/count-badge';
import { WorkbenchSetupModal } from '../workbench/setup/setup-modal';
import { setUpCount } from '../workbench/setup/setup-rules';
import { SplitButton } from './split-button';
import { SectionHeading } from './section-heading';
import { PathSummary, Pill, RowActions } from './table-cells';
import { useListPatch } from './use-list-patch';
import { useRowEditing } from './watchpoint-editing';
import { RaisedPanel } from '../../shell/raised-panel';

type Area = ProjectDto['areas'][number];

/** A page's kind badge with its route beside it, then Shared and Catch-All. */
function KindCell({ area }: { readonly area: Area }) {
  const none = area.role === undefined && area.catchAll !== true;
  return (
    <Group gap={4} wrap="nowrap">
      {area.role === AreaRole.Page ? (
        <>
          <Pill color="blue">Page</Pill>
          {area.route === undefined ? null : (
            <Text size="xs" ff="monospace" c="dimmed">
              {area.route}
            </Text>
          )}
        </>
      ) : null}
      {area.role === AreaRole.Shared ? <Pill color="grape">Shared</Pill> : null}
      {area.catchAll === true ? <Pill color="orange">Catch-All</Pill> : null}
      {none ? (
        <Text size="sm" c="dimmed">
          —
        </Text>
      ) : null}
    </Group>
  );
}

/** The project's areas as a table: a row opens its drawer, Add Area opens an empty one. */
export function AreasSection({ project }: { readonly project: ProjectDto }) {
  const [removing, setRemoving] = useState<Area | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const caret = useRef<HTMLButtonElement>(null);
  const setup = useWorkbenchSetup(project.id);
  const suggestions = setup.data === undefined ? 0 : setUpCount(setup.data, project.leftOutPages);
  const remove = useListPatch(project);
  const overlaps = useAreaOverlaps(project);
  const overlapsOf = (name: string) =>
    overlaps.data?.areas.find((a) => a.name === name)?.overlaps ?? [];
  const edit = useRowEditing<Area>({
    keyOf: (row) => row.name,
    name: (row) => row.name,
    noun: 'area',
  });
  const { editing } = edit;
  const columns: DataTableColumn<Area>[] = [
    {
      accessor: 'name',
      title: 'Name',
      noWrap: true,
      render: (area) => (
        <Stack gap={0}>
          <Text size="sm" fw={600}>
            {area.name}
          </Text>
          {overlapsOf(area.name).map((o) => (
            <Text key={o.earlier} size="xs" c="dimmed">
              {`${String(o.files)} file${o.files === 1 ? '' : 's'} it matches belong${o.files === 1 ? 's' : ''} to ${o.earlier}, which comes first`}
            </Text>
          ))}
        </Stack>
      ),
    },
    {
      accessor: 'kind',
      title: 'Kind',
      noWrap: true,
      render: (area) => <KindCell area={area} />,
    },
    {
      accessor: 'globs',
      title: 'Paths',
      render: (area) => <PathSummary paths={area.globs} />,
    },
    {
      accessor: 'actions',
      title: '',
      width: 90,
      textAlign: 'right',
      render: (area) => (
        <RowActions
          noun="area"
          name={area.name}
          {...(project.areas.length <= 1
            ? { removeBlocked: 'A project keeps at least one area' }
            : {})}
          onEdit={() => {
            edit.request(area);
          }}
          onRemove={() => {
            remove.clear();
            setRemoving(area);
          }}
        />
      ),
    },
  ];
  return (
    <Stack gap="sm" component="section" aria-label="Areas">
      <SectionHeading
        title="Areas"
        line="Split the project into parts, so tasks in different parts run at the same time."
        help={
          <>
            <Text size="sm">
              Each task names the areas it changes. Two tasks in different areas run side by side;
              two in the same area take turns, so they never write the same file at once.
            </Text>
            <Text size="sm">
              Smaller areas mean more work at once: with <code>backend</code> split into{' '}
              <code>billing</code> and <code>search</code>, a billing task and a search task no
              longer wait on each other.
            </Text>
            <Text size="sm">
              A task changes only the files of its areas. Paths are folder patterns, one per line:{' '}
              <code>src/api/**</code> means everything inside src/api/.
            </Text>
            <Text size="sm">
              Not sure where to start? Add Area › Suggest from the Repository proposes areas from
              the code: a page per screen, the code pages share, and the rest.
            </Text>
          </>
        }
        action={
          <SplitButton
            label="Add Area"
            menuLabel="More ways to add areas"
            count={suggestions}
            caretRef={caret}
            onClick={() => {
              edit.request(null);
            }}
          >
            <Menu.Item
              leftSection={<IconSparkles size={16} stroke={1.5} />}
              rightSection={suggestions > 0 ? <CountBadge count={suggestions} /> : null}
              onClick={() => {
                setSuggesting(true);
              }}
            >
              Suggest from the Repository
            </Menu.Item>
          </SplitButton>
        }
      />
      <RaisedPanel>
        <RecordTable<Area>
          aria-label="Areas"
          records={project.areas}
          columns={columns}
          idAccessor="name"
          backgroundColor="transparent"
          verticalSpacing="xs"
          horizontalSpacing="md"
          highlightOnHover
          noRecordsText="No areas"
          rowStyle={() => ({ cursor: 'pointer' })}
          customRowAttributes={() => ({ 'data-keeps-drawer': '' })}
          onRowClick={({ record }) => {
            edit.request(record);
          }}
        />
      </RaisedPanel>
      {edit.opened ? (
        <AreaDrawer
          // A new drawer per area, so one area's draft never leaks into the next.
          key={editing?.name ?? 'new'}
          project={project}
          area={editing}
          onDirty={edit.setDirty}
          onClose={edit.close}
        />
      ) : null}
      <WorkbenchSetupModal
        project={project}
        opened={suggesting}
        onClose={() => {
          setSuggesting(false);
          // The menu item that opened it is gone, so focus comes back to the caret, not the page.
          caret.current?.focus();
        }}
      />
      {edit.discardModal}
      <ConfirmModal
        opened={removing !== null}
        title="Remove Area"
        confirmLabel="Remove Area"
        destructive
        loading={remove.saving}
        error={remove.problem}
        onCancel={() => {
          setRemoving(null);
        }}
        onConfirm={() => {
          if (removing === null) return;
          remove.save({ areas: project.areas.filter((a) => a.name !== removing.name) }, () => {
            setRemoving(null);
          });
        }}
      >
        {`Remove ${removing?.name ?? 'this area'}? Tasks can no longer claim its files by this name.`}
      </ConfirmModal>
    </Stack>
  );
}
